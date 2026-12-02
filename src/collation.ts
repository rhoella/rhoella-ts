/**
 * The UCA collation surface (rhoella#27) — the Rust core via napi
 * (rhoella#31: one engine, four bindings). The addon loads through
 * the token-free loader in ./native.js; without the addon the surface
 * fails LOUD naming the build.
 */
import { loadNapiAddon } from "./native.js";

interface NativeCollation {
  collationSortKey(input: string): Buffer;
  collationCompare(a: string, b: string): number;
  setCldrDataDir(path: string): void;
}

let native: NativeCollation | null = null;

function loadNative(): NativeCollation {
  if (native) return native;
  const loaded = loadNapiAddon() as unknown as NativeCollation;
  if (typeof loaded.collationCompare !== "function") {
    throw new Error(
      "the rhoella napi addon predates the collation surface — rebuild with `npm run build:napi`",
    );
  }
  native = loaded;
  return native;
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
