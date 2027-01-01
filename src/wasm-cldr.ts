/**
 * rhoella/wasm-cldr — the browser loader for the WebAssembly core's CLDR
 * locale surface (rhoella/rhoella-ts#109).
 *
 * The wasm core (`rhoella/wasm`) carries the CLDR locale functions
 * (`plural_category`, `list`, `display_name`, `number_format`,
 * `date_pattern`, `unit_name`, `currency_symbol`, `collation_compare`, …)
 * over a sealed package supplied as text: `set_cldr_manifest(manifestText)`
 * then `add_cldr_artifact(path, text)` per artifact. This module fetches
 * ONLY the artifacts a page needs — the root singletons a family reads
 * (`plural-rules.json`, `list-patterns.json`, …) plus the locale's own
 * artifact per family, resolved through the same subtag ladder the core
 * uses — verifies each artifact's SHA-256 against the manifest seal with
 * WebCrypto BEFORE it is handed to the wasm seam, and registers it. A
 * mismatch throws `CldrSealError` and the artifact never reaches the
 * engine. No 87 MiB download: a locale subset is a handful of files.
 *
 * Browser-compatible: global fetch, crypto.subtle and TextDecoder only —
 * no Node imports. In Node 22+ the same globals exist, and `fetch` /
 * `subtle` can be injected for other runtimes or tests.
 */

/** One artifact's seal in the package manifest: the SHA-256 of the raw
 * bytes (lowercase hex) and, when the manifest records it, the byte
 * length. */
export interface CldrArtifactSeal {
  sha256: string;
  bytes?: number;
}

/** The sealed package manifest (rhoella-cldr's manifest.json): the CLDR
 * release, the locale set and each artifact's seal. The full package's
 * `baked` map is ignored — the wasm seam reads the JSON sources (the
 * wasm build carries no baked binaries). */
export interface CldrSubsetManifest {
  cldr_release: string;
  locales: string[];
  artifacts: Record<string, CldrArtifactSeal>;
  baked?: Record<string, unknown>;
}

/** The two wasm seam functions the loader feeds — the rest of the
 * `rhoella/wasm` module is untouched. */
export interface CldrWasmSeam {
  set_cldr_manifest(manifest: string): void;
  add_cldr_artifact(path: string, text: string): void;
}

/** The fetch shape the loader calls (the global `fetch` fits). */
export type CldrFetch = (url: string) => Promise<Response>;

/** One logical CLDR family: the root artifacts (manifest paths) it
 * reads and the manifest directory its per-locale artifacts live in
 * (`null` for a root-only family). */
export interface CldrFamily {
  readonly roots: readonly string[];
  readonly directory: string | null;
}

/** The most artifact fetches the loader keeps in flight at once. */
const LOAD_CONCURRENCY = 8;

/** Every CLDR family the loader knows, keyed by family name. A root
 * family names the root artifacts directly; a directory family names the
 * per-locale artifact directory (`<directory>/<locale key>.json`,
 * resolved through the subtag ladder against the manifest's keys). */
export const CLDR_FAMILIES: Record<string, CldrFamily> = {
  plural: { roots: ["plural-rules.json"], directory: null },
  "plural-range": { roots: ["plural-rules.json", "plural-ranges.json"], directory: null },
  list: { roots: ["list-patterns.json"], directory: null },
  number: { roots: ["number-symbols.json"], directory: null },
  "number-patterns": { roots: ["number-patterns.json"], directory: null },
  "numbering-systems": {
    roots: ["numbering-systems.json", "numbering-system-symbols.json"],
    directory: null,
  },
  "compact-decimals": { roots: ["compact-decimals.json"], directory: null },
  "currency-supplemental": {
    roots: ["currency-spacing.json", "currency-fractions.json"],
    directory: null,
  },
  week: { roots: ["week-data.json"], directory: null },
  locale: {
    roots: ["locale-aliases.json", "likely-subtags.json", "parent-locales.json"],
    directory: null,
  },
  "language-matching": { roots: ["language-matching.json"], directory: null },
  layout: { roots: ["layout.json"], directory: null },
  measurement: { roots: ["measurement-data.json"], directory: null },
  "day-period": { roots: ["day-period-rules.json"], directory: null },
  "unit-preferences": { roots: ["unit-preferences.json"], directory: null },
  "calendar-preferences": { roots: ["calendar-preferences.json"], directory: null },
  "time-data": { roots: ["time-data.json"], directory: null },
  "time-zone-metazones": { roots: ["time-zone-metazones.json"], directory: null },
  "subdivision-names": { roots: ["subdivision-names.json"], directory: null },
  "subdivision-containment": { roots: ["subdivision-containment.json"], directory: null },
  "territory-containment": { roots: ["territory-containment.json"], directory: null },
  "windows-zones": { roots: ["windows-zones.json"], directory: null },
  "character-fallbacks": { roots: ["character-fallbacks.json"], directory: null },
  grammatical: { roots: ["grammatical-features.json"], directory: null },
  bcp47: { roots: ["bcp47-keywords.json", "subdivision-zone-aliases.json"], directory: null },
  extensions: {
    roots: [
      "context-transforms.json",
      "character-labels.json",
      "typographic-names.json",
      "exemplar-characters.json",
      "segmentations.json",
      "rg-scope.json",
    ],
    directory: null,
  },
  "display-names": { roots: [], directory: "display-names" },
  units: { roots: [], directory: "units" },
  currencies: { roots: [], directory: "currencies" },
  "date-formats": { roots: [], directory: "date-formats" },
  "date-fields": { roots: [], directory: "date-fields" },
  "date-intervals": { roots: [], directory: "date-intervals" },
  calendars: { roots: [], directory: "calendars" },
  delimiters: { roots: [], directory: "delimiters" },
  rbnf: { roots: [], directory: "rbnf" },
  "time-zones": { roots: ["time-zone-metazones.json"], directory: "time-zones" },
  "person-names": { roots: [], directory: "person-names" },
  annotations: { roots: [], directory: "annotations" },
  "annotations-derived": { roots: [], directory: "annotations-derived" },
  collation: { roots: ["collation/root.json"], directory: "collation" },
  // segmentation: the CLDR rules and Unicode properties the core's UAX
  // #29/#14 engine reads; break-dfa.json is the core's break-DFA fast
  // path (rhoella-cldr#179) and is read whenever the package manifest
  // lists it.
  segmentation: {
    roots: ["segmentation-rules.json", "unicode-properties.json", "break-dfa.json"],
    directory: null,
  },
  // transforms: the CLDR transform rules and properties the rule engine
  // reads, plus normalization.json — the pure-TS reader's NFC/NFD
  // tables (the wasm core carries compiled normalization tables).
  transforms: {
    roots: ["transforms.json", "unicode-properties.json", "normalization.json"],
    directory: null,
  },
  // unit-conversion: the conversion tables plus the unit preferences
  // convert_unit_to_preferred reads.
  "unit-conversion": { roots: ["unit-conversion.json", "unit-preferences.json"], directory: null },
  // case-map: the Unicode 18.0.0 case mapping tables (rhoella/rhoella#496)
  // plus the Unicode properties the conditional rules read. The pure-TS
  // reader also needs unicode-properties.json; the wasm core reads it
  // for case_map alone.
  "case-map": { roots: ["casing.json", "unicode-properties.json"], directory: null },
  // supplementary-register: the CLDR 49.1 supplemental lookups
  // (rhoella/rhoella#498) — script metadata, territory info, primary
  // zones, calendar data, code mappings and language groups.
  "supplementary-register": {
    roots: [
      "script-metadata.json",
      "territory-info.json",
      "primary-zones.json",
      "calendar-data.json",
      "code-mappings.json",
      "language-groups.json",
    ],
    directory: null,
  },
};

/** The families `load()` reads when the caller names none: the locale
 * demo set — plural rules and ranges, list patterns, number symbols,
 * display names, dates, units, currencies, RBNF, week data, the locale
 * ladder tables, language matching and layout. */
export const DEFAULT_FAMILIES: readonly string[] = [
  "plural",
  "plural-range",
  "list",
  "number",
  "display-names",
  "units",
  "currencies",
  "date-formats",
  "date-fields",
  "date-intervals",
  "calendars",
  "rbnf",
  "week",
  "locale",
  "language-matching",
  "layout",
];

/** Raised when an artifact fails the manifest seal (wrong SHA-256 or
 * byte length), is missing from the server, or is not in the manifest —
 * the artifact is refused before it reaches the wasm seam. */
export class CldrSealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CldrSealError";
  }
}

export interface WasmCldrLoaderOptions {
  /** The initialised `rhoella/wasm` module (after `await init()`). */
  wasm: CldrWasmSeam;
  /** Where `manifest.json` and the artifact paths are served from
   * (default "/cldr/"). */
  baseUrl?: string | URL;
  /** The manifest text or object. When omitted, `${baseUrl}manifest.json`
   * is fetched. Pass a trusted manifest to pin the seals. */
  manifest?: string | CldrSubsetManifest;
  /** fetch implementation (default the global fetch). */
  fetch?: CldrFetch;
  /** WebCrypto SubtleCrypto (default globalThis.crypto.subtle). */
  subtle?: SubtleCrypto;
  /** Verify each artifact's SHA-256 and byte length against the manifest
   * seal with WebCrypto before it is handed to the wasm seam (default
   * true). `false` skips the loader's check only — the core still
   * checksum-verifies every artifact against the seal on first read. */
  verify?: boolean;
}

/** Locale resolution: exact key first, then subtags stripped from the
 * right ("en-US" → "en", "zh-Hant-TW" → "zh-Hant" → "zh") — the core's
 * ladder, so the artifact the loader fetches is the one the core
 * resolves. */
export function resolveLocaleKey(locale: string, keys: readonly string[]): string | null {
  const parts = String(locale).replace(/_/g, "-").split("-");
  while (parts.length > 0) {
    const candidate = parts.join("-");
    if (keys.includes(candidate)) return candidate;
    parts.pop();
  }
  return null;
}

async function sha256HexOfBytes(bytes: Uint8Array<ArrayBuffer>, subtle: SubtleCrypto): Promise<string> {
  const digest = await subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (const byte of view) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

function joinBase(base: string): string {
  return base.endsWith("/") ? base : `${base}/`;
}

function parseManifestText(text: string): CldrSubsetManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`CLDR manifest is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const manifest = parsed as CldrSubsetManifest;
  if (
    !manifest ||
    typeof manifest !== "object" ||
    typeof manifest.cldr_release !== "string" ||
    !manifest.artifacts ||
    typeof manifest.artifacts !== "object"
  ) {
    throw new Error("CLDR manifest: expected { cldr_release, locales, artifacts }");
  }
  return manifest;
}

/**
 * The verified, lazy, per-locale CLDR package loader for the wasm core.
 *
 * ```ts
 * import init, * as wasm from "rhoella/wasm";
 * import { WasmCldrLoader } from "rhoella/wasm-cldr";
 *
 * await init();
 * const loader = await WasmCldrLoader.create({ wasm, baseUrl: "/cldr/" });
 * await loader.load(["en-US", "ja"], ["plural", "list", "number", "display-names"]);
 * wasm.plural_category("1", "en-US");         // "one"
 * wasm.display_name("de", "ja");              // "ドイツ語"
 * ```
 *
 * `create()` feeds the manifest to `set_cldr_manifest`; `load` /
 * `loadLocale` / `addArtifact` fetch, seal-verify and register the
 * artifacts the requested locales and families need. One loader drives
 * one wasm module's package state: creating another loader on the same
 * module replaces the manifest (the core keeps artifact texts registered
 * earlier in the instance — every read is still verified against the
 * current manifest's seal).
 */
export class WasmCldrLoader {
  /** The parsed manifest. */
  readonly manifest: CldrSubsetManifest;
  private readonly wasm: CldrWasmSeam;
  private readonly baseUrl: string;
  private readonly fetchImpl: CldrFetch;
  private readonly subtle: SubtleCrypto | null;
  private readonly verifySeal: boolean;
  private readonly loaded = new Map<string, string>();
  private readonly pending = new Map<string, Promise<string>>();

  private constructor(
    wasm: CldrWasmSeam,
    manifest: CldrSubsetManifest,
    manifestText: string,
    baseUrl: string,
    fetchImpl: CldrFetch,
    subtle: SubtleCrypto | null,
    verifySeal: boolean,
  ) {
    this.wasm = wasm;
    this.manifest = manifest;
    this.baseUrl = baseUrl;
    this.fetchImpl = fetchImpl;
    this.subtle = subtle;
    this.verifySeal = verifySeal;
    wasm.set_cldr_manifest(manifestText);
  }

  /** Fetch the manifest (unless given) and attach the package to the
   * wasm core. */
  static async create(options: WasmCldrLoaderOptions): Promise<WasmCldrLoader> {
    const baseUrl = joinBase(
      options.baseUrl === undefined
        ? "/cldr/"
        : options.baseUrl instanceof URL
          ? options.baseUrl.href
          : options.baseUrl,
    );
    const fetchImpl: CldrFetch =
      options.fetch ?? ((url: string) => globalThis.fetch(url));
    const verifySeal = options.verify !== false;
    const subtle =
      options.subtle ?? (globalThis.crypto !== undefined ? globalThis.crypto.subtle ?? null : null);
    if (verifySeal && subtle === null) {
      throw new CldrSealError(
        "WebCrypto (crypto.subtle) is unavailable — the browser exposes it only in secure contexts " +
          "(https or localhost); serve the page over https or pass verify: false to rely on the core's own seal check",
      );
    }
    let manifestText: string;
    let manifest: CldrSubsetManifest;
    if (options.manifest === undefined) {
      const url = `${baseUrl}manifest.json`;
      const response = await fetchImpl(url);
      if (!response.ok) {
        throw new CldrSealError(`CLDR manifest: ${url} → HTTP ${response.status}`);
      }
      manifestText = await response.text();
      manifest = parseManifestText(manifestText);
    } else if (typeof options.manifest === "string") {
      manifestText = options.manifest;
      manifest = parseManifestText(manifestText);
    } else {
      manifest = options.manifest;
      manifestText = JSON.stringify(manifest);
    }
    return new WasmCldrLoader(
      options.wasm,
      manifest,
      manifestText,
      baseUrl,
      fetchImpl,
      subtle,
      verifySeal,
    );
  }

  /** The CLDR release the attached manifest pins (e.g. "49.1.0"). */
  get cldrRelease(): string {
    return this.manifest.cldr_release;
  }

  /** Every artifact path the manifest lists (the whole subset). */
  manifestPaths(): string[] {
    return Object.keys(this.manifest.artifacts);
  }

  /** The paths registered with the wasm seam so far, in load order. */
  loadedPaths(): string[] {
    return [...this.loaded.keys()];
  }

  /** Whether an artifact path is registered with the wasm seam. */
  has(path: string): boolean {
    return this.loaded.has(path);
  }

  private family(name: string): CldrFamily {
    const spec = Object.prototype.hasOwnProperty.call(CLDR_FAMILIES, name)
      ? CLDR_FAMILIES[name]
      : undefined;
    if (spec === undefined) {
      throw new Error(
        `unknown CLDR family ${JSON.stringify(name)} (known: ${Object.keys(CLDR_FAMILIES).sort().join(", ")})`,
      );
    }
    return spec;
  }

  /** The manifest's locale keys for a directory family — the
   * `<family>/<key>.json` artifact paths, the family manifest excluded
   * (the core's key list). */
  familyLocaleKeys(directory: string): string[] {
    const prefix = `${directory}/`;
    const keys: string[] = [];
    for (const path of Object.keys(this.manifest.artifacts)) {
      if (!path.startsWith(prefix) || !path.endsWith(".json")) continue;
      const key = path.slice(prefix.length, -".json".length);
      if (key !== "manifest") keys.push(key);
    }
    return keys.sort();
  }

  /** The manifest path one locale's artifact lives at for a directory
   * family — resolved through the subtag ladder against the manifest's
   * keys — or null when the family is root-only or the subset lacks the
   * locale. */
  localeArtifact(locale: string, directory: string): string | null {
    const key = resolveLocaleKey(locale, this.familyLocaleKeys(directory));
    return key === null ? null : `${directory}/${key}.json`;
  }

  /** Every artifact path the locales need for the families: the root
   * artifacts once, then each locale's family artifact through the
   * ladder — only paths the manifest lists (a root or locale the subset
   * does not carry is simply absent). */
  artifactPaths(
    locales: readonly string[],
    families: readonly string[] = DEFAULT_FAMILIES,
  ): string[] {
    const paths = new Set<string>();
    for (const family of families) {
      const spec = this.family(family);
      for (const root of spec.roots) {
        if (this.manifest.artifacts[root] !== undefined) paths.add(root);
      }
      if (spec.directory !== null) {
        for (const locale of locales) {
          const path = this.localeArtifact(locale, spec.directory);
          if (path !== null && this.manifest.artifacts[path] !== undefined) paths.add(path);
        }
      }
    }
    return [...paths];
  }

  /** Fetch, seal-verify (WebCrypto) and register one artifact with the
   * wasm seam. Idempotent and concurrency-safe: a path is fetched once.
   * A manifest miss, an HTTP failure, a byte-length or SHA-256 mismatch
   * throws `CldrSealError` — the artifact is never registered. */
  addArtifact(path: string): Promise<string> {
    const loaded = this.loaded.get(path);
    if (loaded !== undefined) return Promise.resolve(loaded);
    const pending = this.pending.get(path);
    if (pending !== undefined) return pending;
    const entry = this.manifest.artifacts[path];
    if (entry === undefined) {
      return Promise.reject(
        new CldrSealError(`artifact ${JSON.stringify(path)} is not in the package manifest`),
      );
    }
    const task = (async (): Promise<string> => {
      const url = this.baseUrl + path;
      const response = await this.fetchImpl(url);
      if (!response.ok) {
        throw new CldrSealError(`CLDR artifact ${JSON.stringify(path)}: ${url} → HTTP ${response.status}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (entry.bytes !== undefined && bytes.byteLength !== entry.bytes) {
        throw new CldrSealError(
          `size mismatch for ${JSON.stringify(path)}: expected ${entry.bytes} bytes, got ${bytes.byteLength} — ` +
            "the sealed package was modified; restore it from the rhoella-cldr release",
        );
      }
      if (this.verifySeal) {
        const actual = await sha256HexOfBytes(bytes, this.subtle as SubtleCrypto);
        if (actual !== entry.sha256) {
          throw new CldrSealError(
            `checksum mismatch for ${JSON.stringify(path)}: expected ${entry.sha256}, got ${actual} — ` +
              "the sealed package was modified; restore it from the rhoella-cldr release",
          );
        }
      }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      this.wasm.add_cldr_artifact(path, text);
      this.loaded.set(path, text);
      return text;
    })();
    this.pending.set(path, task);
    return task.finally(() => {
      this.pending.delete(path);
    });
  }

  /** Fetch, seal-verify and register the named manifest artifacts; the
   * paths once all are registered. At most LOAD_CONCURRENCY fetches are
   * in flight at once: a browser caps per-origin connections on its own,
   * while Node's fetch opens one connection per call and a burst of a
   * hundred-plus connects overflows a small listen backlog (macOS caps
   * `somaxconn` at 128). */
  async addArtifacts(paths: readonly string[]): Promise<string[]> {
    const unique = [...new Set(paths)];
    const queue = [...unique];
    const worker = async (): Promise<void> => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        await this.addArtifact(next);
      }
    };
    const workers = Math.min(LOAD_CONCURRENCY, unique.length);
    await Promise.all(Array.from({ length: workers }, () => worker()));
    return unique;
  }

  /** Load the artifacts one locale needs for the families: the root
   * artifacts once plus the locale's own artifact per directory family.
   * The per-locale lazy call. */
  async loadLocale(
    locale: string,
    families: readonly string[] = DEFAULT_FAMILIES,
  ): Promise<string[]> {
    return this.addArtifacts(this.artifactPaths([locale], families));
  }

  /** Load the artifacts the locales need for the families (the
   * documented entry point): root singletons plus each locale's family
   * artifact, fetched once, seal-verified, registered. */
  async load(
    locales: readonly string[],
    families: readonly string[] = DEFAULT_FAMILIES,
  ): Promise<string[]> {
    return this.addArtifacts(this.artifactPaths(locales, families));
  }
}
