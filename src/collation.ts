/**
 * The UCA collation surface (rhoella#27) — the Rust core via napi
 * (rhoella#31: one engine, four bindings). The addon loads through
 * the token-free loader in ./native.js; without the addon the surface
 * fails LOUD naming the build.
 */
import { loadNapiAddon } from "./native.js";

interface NativeCollation {
  collationSortKey(input: string, locale?: string | null): Buffer;
  collationCompare(a: string, b: string, locale?: string | null): number;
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

/** The UCA sort key bytes for one string under the locale's collation
 * (root when `locale` is omitted) — the sealed tailoring resolved
 * through the subtag ladder (rhoella#38). */
export function collationSortKey(input: string, locale?: string): Buffer {
  return loadNative().collationSortKey(input, locale ?? null);
}

/** Byte-level collation of two strings: -1 / 0 / 1 under the locale's
 * collation (root when `locale` is omitted). */
export function collationCompare(a: string, b: string, locale?: string): number {
  return loadNative().collationCompare(a, b, locale ?? null);
}
