/**
 * The read-only DATA layer (the Context architecture, owner ruling
 * 2026-12-23): global read-only content CAN be shared. Everything here
 * is loaded once, immutable after load — the parsed artifacts, the
 * manifests and the derived locale indexes are frozen — and read by
 * identity by every caller in the process. It resets only when the
 * source changes (`useCldrData` / `clearCldrData`).
 *
 * The state compiled FROM this data (RBNF rule groups, collation
 * comparators) lives in ./context.js: a separate layer, so a source
 * change drops the compiled state together with the data it was built
 * from. Per-call state never lives at module level.
 */

/** Reads one artifact of the package, relative to its root
 * ("manifest.json", "plural-rules.json", "calendars/en.json", …) and
 * returns its exact bytes as a string. Supplied by the runtime entry
 * points (node: the filesystem; tests: the fixture copy). */
export type CldrReader = (path: string) => string;

/** The sealed package manifest: the pinned CLDR release, the locale set
 * it carries, and the per-artifact seals. */
export interface CldrManifest {
  cldr_release: string;
  locales: string[];
  artifacts: Record<string, { sha256: string; bytes: number }>;
}

/** The punctuation family manifest (bundled with the engine). */
export interface FamilyManifest {
  schema: string;
  profiles: Record<string, { file: string; sha256: string }>;
}

/** One bundled punctuation profile, addressed by its locale tag. */
export interface ProfileData {
  [key: string]: unknown;
}

export const Data = {
  /** The attached package reader; null when no source is attached (the
   * locale functions then raise CldrError naming the install). */
  reader: null as CldrReader | null,

  /** The parsed package manifest (frozen). */
  manifest: null as CldrManifest | null,

  /** The parsed punctuation family manifest (frozen). */
  punctuationManifest: null as FamilyManifest | null,

  /** Parsed artifacts by package path ("rbnf/ja.json"), deep-frozen. */
  artifacts: new Map<string, unknown>(),

  /** Parsed punctuation profiles by locale tag, deep-frozen. */
  profiles: new Map<string, ProfileData>(),

  /** The derived locale indexes, one frozen set per index name. */
  indexes: new Map<string, string[]>(),

  /** Read-through memo for one derived locale index: computed once per
   * source, then shared by identity. Frozen on entry — a caller that
   * mutates the published array would corrupt every later lookup (the
   * cast keeps the published `string[]` element type). */
  index(name: string, loader: () => string[]): string[] {
    let value = Data.indexes.get(name);
    if (value === undefined) {
      value = Object.freeze(loader()) as string[];
      Data.indexes.set(name, value);
    }
    return value;
  },

  /** Drop every loaded value: the source changed, so nothing read from
   * the previous one may survive. The next read re-verifies the seals
   * (the bundled punctuation profiles included). */
  reset(): void {
    Data.reader = null;
    Data.manifest = null;
    Data.punctuationManifest = null;
    Data.artifacts.clear();
    Data.profiles.clear();
    Data.indexes.clear();
  },
};
