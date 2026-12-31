/**
 * The napi addon loader (rhoella-ts#108) — token-free: no import.meta
 * (the CJS build bans the token under module CommonJS). Resolution
 * order, cached after the first attempt:
 *
 * 1. `RHOELLA_NAPI_PATH` — an explicit `.node` file, or a directory
 *    holding one (a platform package directory, or a built `napi/`)
 * 2. the installed platform package `rhoella-<platform>` — the npm
 *    optionalDependency of the `rhoella` package matching this host
 *    (linux-x64-gnu / -musl, linux-arm64-gnu / -musl, darwin-x64 /
 *    -arm64, win32-x64-msvc / -arm64-msvc)
 * 3. the workspace repo layout (`napi/index.js`, the napi-rs build
 *    output of `npm run build:napi`, or `<cwd>/napi/index.js`)
 *
 * `RHOELLA_NAPI_DISABLE=1` forces the pure TypeScript lane (the loader
 * throws the disabled error so every call site falls back). A set
 * `RHOELLA_NAPI_PATH` never falls through: an explicit override that
 * fails is an error. Loads loud — never silently.
 */
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";

export interface NapiStatus {
  /** Whether the native binding loaded (from any source). */
  available: boolean;
  /** The host platform key, e.g. "darwin-arm64" (null outside the matrix). */
  platform: string | null;
  /** The platform package name, e.g. "rhoella-darwin-arm64". */
  package: string | null;
  /** The file/directory the binding loaded from (null when unavailable). */
  path: string | null;
  /** Why the binding is unavailable (null when available). */
  error: string | null;
}

let cached: Record<string, unknown> | null = null;
let status: NapiStatus | null = null;
let warnedFallback = false;

function isMuslRuntime(): boolean {
  const report = process.report;
  if (!report || typeof report.getReport !== "function") return true;
  try {
    const report = process.report.getReport() as { header?: { glibcVersionRuntime?: string } };
    const header = report.header;
    return !header || !header.glibcVersionRuntime;
  } catch {
    return true;
  }
}

/**
 * The platform key for a host (e.g. "linux-x64-gnu"), or null when the
 * host is outside the eight-platform native matrix.
 */
export function napiPlatformKey(
  platform: string = process.platform,
  arch: string = process.arch,
  musl: boolean = isMuslRuntime(),
): string | null {
  if (platform === "linux") {
    if (arch !== "x64" && arch !== "arm64") return null;
    return `linux-${arch}-${musl ? "musl" : "gnu"}`;
  }
  if (platform === "darwin") {
    return arch === "x64" || arch === "arm64" ? `darwin-${arch}` : null;
  }
  if (platform === "win32") {
    return arch === "x64" || arch === "arm64" ? `win32-${arch}-msvc` : null;
  }
  return null;
}

/** The npm package name of the native binding for a platform key. */
export function napiPlatformPackage(key: string | null): string | null {
  return key ? `rhoella-${key}` : null;
}

function asAddon(mod: unknown): Record<string, unknown> | null {
  if (!mod || typeof mod !== "object") return null;
  const withDefault = mod as { default?: unknown };
  const candidate =
    withDefault.default && typeof withDefault.default === "object"
      ? (withDefault.default as Record<string, unknown>)
      : (mod as Record<string, unknown>);
  return typeof candidate.cldrRelease === "function" ||
    typeof candidate.formatWithOptions === "function" ||
    typeof candidate.collationCompare === "function"
    ? candidate
    : null;
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0];
}

function rhoellaPackageDir(req: NodeRequire): string | null {
  try {
    return path.dirname(req.resolve("rhoella/package.json"));
  } catch {
    return null;
  }
}

interface Loaded {
  mod: unknown;
  pkg: string | null;
  file: string | null;
}

/** The loader's last outcome without forcing a load attempt (diagnostics). */
export function napiStatus(): NapiStatus {
  if (!status) {
    try {
      loadNapiAddon();
    } catch {
      // loadNapiAddon records the failure in `status`.
    }
  }
  if (!status) {
    return {
      available: false,
      platform: napiPlatformKey(),
      package: napiPlatformPackage(napiPlatformKey()),
      path: null,
      error: "the rhoella native core was not loaded",
    };
  }
  return { ...status };
}

/** True when RHOELLA_NAPI_DISABLE asks for the pure TypeScript lane. */
function napiDisabled(): boolean {
  const value = process.env.RHOELLA_NAPI_DISABLE;
  return value !== undefined && value !== "" && value !== "0" && value.toLowerCase() !== "false";
}

/**
 * Warn once that the native core is unavailable and the pure
 * TypeScript readers serve instead (the loud fallback, rhoella-ts#108).
 */
export function warnNativeFallback(error: unknown): void {
  if (warnedFallback) return;
  warnedFallback = true;
  const pkg = napiPlatformPackage(napiPlatformKey());
  console.error(
    `rhoella: the native core is unavailable (${firstLine(error)}) — falling back to the pure TypeScript readers; ` +
      `install ${pkg ?? "the matching rhoella-<platform> optional dependency"} (an optionalDependency of rhoella) for the native engine and collation`,
  );
}

/** Test hook: forget the cached load outcome (and the warning latch). */
export function resetNapiLoaderState(): void {
  cached = null;
  status = null;
  warnedFallback = false;
}

export function loadNapiAddon(): Record<string, unknown> {
  if (cached) return cached;
  if (status && !status.available) throw new Error(status.error ?? "the rhoella native core is not available");

  const key = napiPlatformKey();
  const pkgName = napiPlatformPackage(key);
  // A dummy file INSIDE cwd: createRequire resolves from the file's
  // directory, and `cwd + "/"` is a directory path whose dirname is the
  // parent on Windows (path.win32.dirname("C:\\a\\b\\") === "C:\\a").
  const reqCwd = createRequire(path.join(process.cwd(), "__rhoella__.js"));
  const pkgDir = rhoellaPackageDir(reqCwd);
  const failures: string[] = [];

  if (napiDisabled()) {
    const message =
      "RHOELLA_NAPI_DISABLE is set — the pure TypeScript lane is in use";
    status = { available: false, platform: key, package: pkgName, path: null, error: message };
    throw new Error(message);
  }

  const fail = (describe: string, error: unknown): void => {
    failures.push(`${describe} (${firstLine(error)})`);
  };

  const attempt = (describe: string, fn: () => Loaded): Record<string, unknown> | null => {
    try {
      const loaded = fn();
      const addon = asAddon(loaded.mod);
      if (!addon) throw new Error("module does not export the rhoella native binding");
      cached = addon;
      status = { available: true, platform: key, package: loaded.pkg, path: loaded.file, error: null };
      return cached;
    } catch (error) {
      fail(describe, error);
      return null;
    }
  };

  // 1. Explicit override — never falls through to another source.
  const override = process.env.RHOELLA_NAPI_PATH;
  if (override) {
    const resolved = path.resolve(override);
    const loaded = attempt(`RHOELLA_NAPI_PATH=${override}`, () => {
      if (!fs.existsSync(resolved)) throw new Error("path does not exist");
      if (fs.statSync(resolved).isDirectory()) {
        const js = path.join(resolved, "index.js");
        if (fs.existsSync(js)) return { mod: reqCwd(js), pkg: null, file: js };
        if (fs.existsSync(path.join(resolved, "package.json"))) {
          const entry = reqCwd.resolve(resolved);
          return { mod: reqCwd(resolved), pkg: null, file: entry };
        }
        const local = key
          ? [path.join(resolved, `index.${key}.node`), path.join(resolved, `rhoella.${key}.node`)]
          : [];
        for (const candidate of local) {
          if (fs.existsSync(candidate)) return { mod: reqCwd(candidate), pkg: null, file: candidate };
        }
        throw new Error("directory carries no index.js, package.json or .node binding");
      }
      return { mod: reqCwd(resolved), pkg: null, file: resolved };
    });
    if (loaded) return loaded;
    const message =
      `the rhoella native core could not be loaded from RHOELLA_NAPI_PATH: ${failures.join("; ")}`;
    status = { available: false, platform: key, package: pkgName, path: null, error: message };
    throw new Error(message);
  }

  // 2. The installed platform package (optionalDependency of rhoella):
  //    resolved from the rhoella package's own location first (covers a
  //    nested node_modules/rhoella/node_modules layout), then from the
  //    consumer's working directory (the hoisted layout npm uses).
  if (key && pkgName) {
    if (pkgDir) {
      const loaded = attempt(`platform package ${pkgName} (from ${pkgDir})`, () => {
        const reqPkg = createRequire(path.join(pkgDir, "package.json"));
        const file = reqPkg.resolve(pkgName);
        return { mod: reqPkg(pkgName), pkg: pkgName, file };
      });
      if (loaded) return loaded;
    }
    const loaded = attempt(`platform package ${pkgName}`, () => {
      const file = reqCwd.resolve(pkgName);
      return { mod: reqCwd(pkgName), pkg: pkgName, file };
    });
    if (loaded) return loaded;
  } else {
    failures.push(`platform ${process.platform}/${process.arch} is not in the native matrix`);
  }

  // 3. The workspace repo layout (`npm run build:napi` → napi/index.js).
  const repoLoaders: string[] = [];
  if (pkgDir) repoLoaders.push(path.join(pkgDir, "napi", "index.js"));
  const cwdLoader = path.join(process.cwd(), "napi", "index.js");
  if (!repoLoaders.includes(cwdLoader)) repoLoaders.push(cwdLoader);
  for (const loader of repoLoaders) {
    if (!fs.existsSync(loader)) continue;
    const loaded = attempt(`repo build ${loader}`, () => ({
      mod: reqCwd(loader),
      pkg: null,
      file: loader,
    }));
    if (loaded) return loaded;
  }

  const wanted = pkgName ?? "rhoella-<platform>";
  const message =
    `the rhoella native core is not available for ${process.platform}/${process.arch} — ` +
    `install the matching optional dependency ${wanted} (normally installed with rhoella), ` +
    `or build it in a checkout with \`npm run build:napi\`. Tried: ${failures.join("; ")}`;
  status = { available: false, platform: key, package: pkgName, path: null, error: message };
  throw new Error(message);
}
