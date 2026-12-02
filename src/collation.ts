/**
 * The UCA collation surface (rhoella#27) — the Rust core via napi
 * (rhoella#31: one engine, four bindings). The addon loads from napi/
 * (built by `npm run build:napi`); without it the surface fails LOUD
 * naming the build.
 */
import { createRequire } from "node:module";

interface NativeCollation {
  collationSortKey(input: string): Buffer;
  collationCompare(a: string, b: string): number;
  setCldrDataDir(path: string): void;
}

let native: NativeCollation | null = null;

function loadNative(): NativeCollation {
  if (native) return native;
  const require = createRequire(import.meta.url);
  try {
    native = require("../napi/index.js") as NativeCollation;
    return native;
  } catch (error) {
    throw new Error(
      "the rhoella collation surface needs the napi addon — build it with `npm run build:napi` " +
        `(load failed: ${error instanceof Error ? error.message : String(error)})`,
    );
  }
}

/** Point the core's CLDR loader at a sealed rhoella-cldr package directory. */
export function setCldrDataDir(path: string): void {
  loadNative().setCldrDataDir(path);
}

/** The UCA sort key bytes for one string (the root collation). */
export function collationSortKey(input: string): Buffer {
  return loadNative().collationSortKey(input);
}

/** Byte-level collation of two strings: -1 / 0 / 1 per the root table. */
export function collationCompare(a: string, b: string): number {
  return loadNative().collationCompare(a, b);
}
