/**
 * Native addon distribution (rhoella-ts#108): the platform package
 * manifests and optionalDependencies stay in sync with the root
 * version; the loader maps hosts to the eight-platform matrix,
 * resolves the installed platform package (and the repo build), honours
 * RHOELLA_NAPI_PATH / RHOELLA_NAPI_DISABLE, and falls back to the pure
 * TypeScript readers LOUDLY when the addon is absent.
 *
 * Run from the repository root (after `npm run build:napi` for the
 * native-lane assertions; they skip cleanly without the build):
 *   node --experimental-strip-types --import tsx test_napi_distribution.ts
 */
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { loadNapiAddon, napiPlatformKey, napiPlatformPackage, napiStatus } from "./src/native.js";
import { collationCompare } from "./src/collation.js";
import { pluralCategory } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const FIXTURES = path.join(ROOT, "fixtures", "cldr");
const KEYS = [
  "linux-x64-gnu",
  "linux-x64-musl",
  "linux-arm64-gnu",
  "linux-arm64-musl",
  "darwin-x64",
  "darwin-arm64",
  "win32-x64-msvc",
  "win32-arm64-msvc",
];

// ---------------------------------------------------------------------------
// Child mode: prove one resolution/fallback lane in a fresh process.
// ---------------------------------------------------------------------------
function runChild(mode: string, extraArgs: string[], env: Record<string, string | undefined>, cwd: string) {
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...process.env, ...env })) {
    if (value !== undefined) merged[key] = value;
  }
  return spawnSync(
    process.execPath,
    ["--experimental-strip-types", "--import", tsx, path.join(ROOT, "test_napi_distribution.ts"), "--child", mode, ...extraArgs],
    { cwd, env: merged, encoding: "utf8" },
  );
}

async function child(mode: string, args: string[]): Promise<void> {
  const hostKey = napiPlatformKey();
  if (mode === "pure-disable") {
    let error: unknown;
    try {
      loadNapiAddon();
    } catch (caught) {
      error = caught;
    }
    assert.ok(error instanceof Error && /RHOELLA_NAPI_DISABLE/.test(error.message), `disabled error: ${String(error)}`);
    const status = napiStatus();
    assert.strictEqual(status.available, false);
    assert.match(String(status.error), /RHOELLA_NAPI_DISABLE/);
    let collationError: unknown;
    try {
      collationCompare("a", "b", "en");
    } catch (caught) {
      collationError = caught;
    }
    assert.ok(collationError instanceof Error, "collation raises in the pure lane");
    assert.match(collationError.message, /RHOELLA_NAPI_DISABLE|native core/);
    useNodeCldrData(FIXTURES); // warns once on stderr, pure readers serve
    assert.strictEqual(pluralCategory(1, "en"), "one");
    assert.strictEqual(pluralCategory(2, "ru"), "few");
  } else if (mode === "override-bad") {
    assert.throws(() => loadNapiAddon(), /RHOELLA_NAPI_PATH/);
    assert.throws(() => loadNapiAddon(), /path does not exist/);
    assert.strictEqual(napiStatus().available, false);
    // The explicit override must not fall through to the repo build.
    assert.ok(!String(napiStatus().path ?? "").includes("napi"));
  } else if (mode === "override-file" || mode === "override-dir") {
    const addon = loadNapiAddon();
    assert.strictEqual(typeof addon.cldrRelease, "function");
    const status = napiStatus();
    assert.strictEqual(status.available, true);
    assert.strictEqual(status.package, null, "an explicit override is not a platform package");
    assert.ok(status.path, "the override path is recorded");
    useNodeCldrData(FIXTURES);
    assert.strictEqual(pluralCategory(1, "en"), "one");
    assert.strictEqual(collationCompare("a", "b", "en"), -1);
    process.stdout.write(`child:${mode} ${status.path}\n`);
  } else if (mode === "platform-package") {
    const status = napiStatus();
    assert.strictEqual(status.available, true, `platform package load: ${JSON.stringify(status)}`);
    assert.strictEqual(status.platform, hostKey);
    assert.strictEqual(status.package, `rhoella-${hostKey}`);
    assert.ok(status.path && status.path.includes(path.join("node_modules", `rhoella-${hostKey}`)), `loaded from the platform package: ${status.path}`);
    const addon = loadNapiAddon();
    assert.strictEqual(typeof addon.setCldrDataDir, "function");
    useNodeCldrData(FIXTURES);
    assert.strictEqual(pluralCategory(1, "en"), "one");
    assert.strictEqual(collationCompare("a", "b", "en"), -1);
    process.stdout.write(`child:platform-package ${status.path}\n`);
  } else {
    throw new Error(`unknown child mode ${JSON.stringify(mode)} (${args.join(" ")})`);
  }
}

if (process.argv[2] === "--child") {
  child(process.argv[3], process.argv.slice(4)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  main();
}

function main(): void {
  // 1. The platform manifests and optionalDependencies agree with the root.
  const root = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    version: string;
    optionalDependencies?: Record<string, string>;
  };
  const expectedNames = KEYS.map((key) => `rhoella-${key}`).sort();
  assert.deepStrictEqual(
    Object.keys(root.optionalDependencies ?? {}).sort(),
    expectedNames,
    "package.json optionalDependencies names the eight platform packages",
  );
  const expectedOsCpu: Record<string, { os: string; cpu: string; libc?: string }> = {
    "linux-x64-gnu": { os: "linux", cpu: "x64", libc: "glibc" },
    "linux-x64-musl": { os: "linux", cpu: "x64", libc: "musl" },
    "linux-arm64-gnu": { os: "linux", cpu: "arm64", libc: "glibc" },
    "linux-arm64-musl": { os: "linux", cpu: "arm64", libc: "musl" },
    "darwin-x64": { os: "darwin", cpu: "x64" },
    "darwin-arm64": { os: "darwin", cpu: "arm64" },
    "win32-x64-msvc": { os: "win32", cpu: "x64" },
    "win32-arm64-msvc": { os: "win32", cpu: "arm64" },
  };
  for (const key of KEYS) {
    const name = `rhoella-${key}`;
    assert.strictEqual(root.optionalDependencies?.[name], root.version, `${name} is pinned to the root version ${root.version}`);
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "npm", key, "package.json"), "utf8")) as {
      name: string;
      version: string;
      os: string[];
      cpu: string[];
      libc?: string[];
      main: string;
      files: string[];
    };
    assert.strictEqual(manifest.name, name, `npm/${key}/package.json name`);
    assert.strictEqual(manifest.version, root.version, `npm/${key}/package.json version matches the root version`);
    assert.deepStrictEqual(manifest.os, [expectedOsCpu[key].os], `npm/${key}/package.json os`);
    assert.deepStrictEqual(manifest.cpu, [expectedOsCpu[key].cpu], `npm/${key}/package.json cpu`);
    if (expectedOsCpu[key].libc) {
      assert.deepStrictEqual(manifest.libc, [expectedOsCpu[key].libc], `npm/${key}/package.json libc`);
    } else {
      assert.strictEqual(manifest.libc, undefined, `npm/${key}/package.json carries no libc`);
    }
    assert.strictEqual(manifest.main, `rhoella.${key}.node`, `npm/${key}/package.json main`);
    assert.ok(manifest.files.includes(manifest.main), `npm/${key}/package.json files includes the binary`);
  }

  // 2. The platform key mapping (the eight-platform matrix).
  assert.strictEqual(napiPlatformKey("linux", "x64", false), "linux-x64-gnu");
  assert.strictEqual(napiPlatformKey("linux", "x64", true), "linux-x64-musl");
  assert.strictEqual(napiPlatformKey("linux", "arm64", false), "linux-arm64-gnu");
  assert.strictEqual(napiPlatformKey("linux", "arm64", true), "linux-arm64-musl");
  assert.strictEqual(napiPlatformKey("darwin", "x64", false), "darwin-x64");
  assert.strictEqual(napiPlatformKey("darwin", "arm64", false), "darwin-arm64");
  assert.strictEqual(napiPlatformKey("win32", "x64", false), "win32-x64-msvc");
  assert.strictEqual(napiPlatformKey("win32", "arm64", false), "win32-arm64-msvc");
  assert.strictEqual(napiPlatformKey("linux", "ia32", false), null);
  assert.strictEqual(napiPlatformKey("freebsd", "x64", false), null);
  assert.strictEqual(napiPlatformKey("darwin", "arm", false), null);
  assert.strictEqual(napiPlatformPackage("darwin-arm64"), "rhoella-darwin-arm64");
  assert.strictEqual(napiPlatformPackage(null), null);

  // 3. The repo build resolves through the repo layout (napi/index.js).
  const hostKey = napiPlatformKey();
  const repoLoader = path.join(ROOT, "napi", "index.js");
  const hostBinary = hostKey ? path.join(ROOT, "napi", `index.${hostKey}.node`) : null;
  const nativeBuilt = fs.existsSync(repoLoader) && hostBinary !== null && fs.existsSync(hostBinary);
  if (hostKey && nativeBuilt) {
    const addon = loadNapiAddon();
    assert.strictEqual(typeof addon.cldrRelease, "function");
    const status = napiStatus();
    assert.strictEqual(status.available, true, JSON.stringify(status));
    assert.strictEqual(status.platform, hostKey);
    assert.strictEqual(status.package, null, "the repo layout is not a platform package");
    assert.ok(status.path && status.path.endsWith(path.join("napi", "index.js")), `repo layout path: ${status.path}`);
    useNodeCldrData(FIXTURES);
    assert.strictEqual(pluralCategory(1, "en"), "one");
    assert.strictEqual(collationCompare("a", "b", "en"), -1);
  } else {
    console.log("skip: napi/index.js not built (run `npm run build:napi`) — native-lane assertions skipped");
  }

  // 4. RHOELLA_NAPI_DISABLE=1 forces the pure lane with the loud warning.
  const pure = runChild("pure-disable", [], { RHOELLA_NAPI_DISABLE: "1", RHOELLA_NAPI_PATH: undefined }, ROOT);
  assert.strictEqual(pure.status, 0, `pure-disable child failed:\n${pure.stderr}`);
  assert.match(pure.stderr, /falling back to the pure TypeScript readers/, `the loud fallback warning: ${pure.stderr}`);
  assert.ok(pure.stderr.includes(`rhoella-${hostKey}`), `the warning names the platform package: ${pure.stderr}`);

  // 5. RHOELLA_NAPI_PATH: an explicit override never falls through.
  const badOverride = runChild(
    "override-bad",
    [],
    { RHOELLA_NAPI_PATH: path.join(os.tmpdir(), "rhoella-no-such-addon-dir"), RHOELLA_NAPI_DISABLE: undefined },
    ROOT,
  );
  assert.strictEqual(badOverride.status, 0, `override-bad child failed:\n${badOverride.stderr}`);

  if (hostKey && nativeBuilt && hostBinary) {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "rhoella-napi-override-"));
    try {
      const fileOverride = runChild(
        "override-file",
        [],
        { RHOELLA_NAPI_PATH: hostBinary, RHOELLA_NAPI_DISABLE: undefined },
        empty,
      );
      assert.strictEqual(fileOverride.status, 0, `override-file child failed:\n${fileOverride.stderr}`);
      assert.ok(fileOverride.stdout.includes(hostBinary), "the override file path is the loaded binding");

      const dirOverride = runChild(
        "override-dir",
        [],
        { RHOELLA_NAPI_PATH: path.join(ROOT, "napi"), RHOELLA_NAPI_DISABLE: undefined },
        empty,
      );
      assert.strictEqual(dirOverride.status, 0, `override-dir child failed:\n${dirOverride.stderr}`);
      assert.ok(dirOverride.stdout.includes(path.join("napi", "index.js")), "the override directory loads napi/index.js");
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }

    // 6. The installed platform package layout: node_modules/rhoella-<key>
    //    whose main is the .node binary (what the npm optionalDependency
    //    installs).
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rhoella-napi-package-"));
    try {
      const packageDir = path.join(scratch, "node_modules", `rhoella-${hostKey}`);
      fs.mkdirSync(packageDir, { recursive: true });
      fs.copyFileSync(hostBinary, path.join(packageDir, `rhoella.${hostKey}.node`));
      fs.writeFileSync(
        path.join(packageDir, "package.json"),
        JSON.stringify({ name: `rhoella-${hostKey}`, version: root.version, main: `rhoella.${hostKey}.node` }, null, 2),
      );
      const platformChild = runChild(
        "platform-package",
        [],
        { RHOELLA_NAPI_DISABLE: undefined, RHOELLA_NAPI_PATH: undefined },
        scratch,
      );
      assert.strictEqual(platformChild.status, 0, `platform-package child failed:\n${platformChild.stderr}`);
      assert.ok(!platformChild.stderr.includes("falling back to the pure TypeScript readers"), "no fallback warning when the platform package loads");
      assert.ok(platformChild.stdout.includes(`rhoella-${hostKey}`), "the platform package was the load source");
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }

  console.log(
    `napi distribution: ${KEYS.length} platform packages in sync with ${root.version}; ` +
      `loader matrix, platform-package resolution, RHOELLA_NAPI_PATH override and loud pure fallback verified` +
      (hostKey && nativeBuilt ? ` (${hostKey})` : " (native build absent: repo-layout lane skipped)"),
  );
}
