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
  collationSortKeyWith(input: string, locale: string | null, options: string | null): Buffer;
  collationCompareWith(a: string, b: string, locale: string | null, options: string | null): number;
  collationSearch(
    haystack: string,
    needle: string,
    locale: string | null,
    options: string | null,
  ): number[] | null;
  setCldrDataDir(path: string): void;
}

/** The runtime collation options (rhoella/rhoella#270): strength levels,
 * case level, the case-first override, numeric digit ordering and
 * ignore-punctuation — over the precompiled tailorings. */
export interface CollationOptions {
  strength?: "primary" | "secondary" | "tertiary" | "quaternary" | "identical";
  caseFirst?: "upper" | "lower";
  caseLevel?: boolean;
  numeric?: boolean;
  ignorePunctuation?: boolean;
}

const OPTION_KEYS = new Set(["strength", "caseFirst", "caseLevel", "numeric", "ignorePunctuation"]);

function optionsJson(options?: CollationOptions): string | null {
  if (options === undefined) return null;
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) {
      throw new Error(`unknown collation option ${JSON.stringify(key)}`);
    }
  }
  const out: Record<string, unknown> = {};
  if (options.strength !== undefined) out["strength"] = options.strength;
  if (options.caseFirst !== undefined) out["case_first"] = options.caseFirst;
  if (options.caseLevel !== undefined) out["case_level"] = options.caseLevel;
  if (options.numeric !== undefined) out["numeric"] = options.numeric;
  if (options.ignorePunctuation !== undefined) out["ignore_punctuation"] = options.ignorePunctuation;
  return JSON.stringify(out);
}

// Engine handle (not Data, not Context): the loaded napi addon module
// for the native collation comparator; the Rust core owns the compiled
// comparators behind that boundary.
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
 * through the subtag ladder (rhoella#38) — and the runtime options
 * (rhoella/rhoella#270; with no options the key is the pre-options
 * encoding, with options the fixed-width v2 encoding). */
export function collationSortKey(
  input: string,
  locale?: string,
  options?: CollationOptions,
): Buffer {
  const native = loadNative();
  if (options === undefined) return native.collationSortKey(input, locale ?? null);
  return native.collationSortKeyWith(input, locale ?? null, optionsJson(options));
}

/** Byte-level collation of two strings: -1 / 0 / 1 under the locale's
 * collation (root when `locale` is omitted) and the runtime options. */
export function collationCompare(
  a: string,
  b: string,
  locale?: string,
  options?: CollationOptions,
): number {
  const native = loadNative();
  if (options === undefined) return native.collationCompare(a, b, locale ?? null);
  return native.collationCompareWith(a, b, locale ?? null, optionsJson(options));
}

/** Collation-based substring search (rhoella/rhoella#270): the first
 * match of `needle` in `haystack` under the options — [start, end] as
 * code-point offsets into haystack (end exclusive), or null. */
export function collationSearch(
  haystack: string,
  needle: string,
  locale?: string,
  options?: CollationOptions,
): [number, number] | null {
  const native = loadNative();
  const found = native.collationSearch(haystack, needle, locale ?? null, optionsJson(options));
  return found == null ? null : [found[0], found[1]];
}
