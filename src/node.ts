/**
 * Node entry: filesystem-backed resource loading for the rhoella core.
 * The core (index.ts) has no platform APIs and stays deployable to
 * wasm and browser runtimes.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { Bundle, useCldrData, useNativeCldrData } from "./index.js";
import { warnNativeFallback } from "./native.js";

export { napiStatus } from "./native.js";
export type { NapiStatus } from "./native.js";

export function loadResource(path: string): Bundle {
  return new Bundle().addResource(fs.readFileSync(path, "utf-8"));
}

/**
 * Wires the sealed CLDR data package into the loader. The source
 * resolves in this order:
 *
 * 1. `dir` — an explicit package directory (manifest.json +
 *    artifacts, the rhoella-cldr layout)
 * 2. the `RHOELLA_CLDR_DATA` environment variable (the test override)
 * 3. the installed rhoella-cldr package — the same node_modules walk
 *    `require()` performs from the working directory upward
 *
 * Without any of the three, the locale functions raise CldrError
 * naming the install (`npm install rhoella-cldr`); the core Fluent
 * functions are unaffected.
 */
export function useNodeCldrData(dir?: string): void {
  const resolved = dir ?? process.env.RHOELLA_CLDR_DATA ?? packageDataDir();
  if (!resolved) {
    // No source anywhere: detach, so the loader serves the named
    // CldrError instead of a confusing read failure.
    useCldrData(null);
    useNativeCldrData(null);
    return;
  }
  useCldrData((artifact) =>
    fs.readFileSync(path.join(resolved, artifact), "utf-8"));
  try {
    useNativeCldrData(resolved);
  } catch (error) {
    // The addon is optional: the pure readers keep serving — LOUDLY
    // (rhoella-ts#108): a host without the platform package runs the
    // pure TypeScript lane and hears about it once (warnNativeFallback).
    warnNativeFallback(error);
  }
}

/** The installed rhoella-cldr package's data directory, or null: the
 * node_modules walk from the working directory upward (the lookup
 * require() performs relative to the host project). Kept free of
 * import.meta/createRequire so the CJS build compiles the same file. */
function packageDataDir(): string | null {
  let dir = process.cwd();
  for (;;) {
    const candidate = path.join(dir, "node_modules", "rhoella-cldr");
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
