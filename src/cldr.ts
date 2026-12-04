/**
 * The sealed CLDR data package loader, ported from the Ruby reference
 * (reference/ruby/rhoella/cldr.rb): compact JSON artifacts baked
 * offline from unicode-org/cldr-json at the release pinned in
 * manifest.json (CLDR 49 as shipped — the rhoella/rhoella
 * tools/bake_cldr.rb pipeline). The DATA is not bundled with rhoella:
 * it lives in the optional rhoella-cldr package, discovered per
 * runtime, or any directory the host supplies (useCldrData /
 * RHOELLA_CLDR_DATA). Without it the locale functions raise CldrError
 * naming the install — loud, never silently wrong.
 *
 * Every read is lazy and checksum-verified against the manifest seal
 * (sha256 per artifact, computed over the raw bytes); a corrupted or
 * stale artifact raises CldrError instead of serving wrong locale data
 * (the normative-output law). No side effects at import: the first
 * load happens on first use; artifacts are parsed once and deep-frozen.
 */
import { FluentError } from "./errors.js";
import { sha256Hex } from "./sha256.js";
import { Group } from "./rbnf.js";
import { PluralRules } from "./plural-rules.js";

/** Raised by the sealed CLDR package when it cannot serve a request
 * (no data installed, a locale or ruleset the package does not carry,
 * a checksum mismatch against the manifest seal). */
export class CldrError extends FluentError {
  constructor(message: string) {
    super(message);
    this.name = "CldrError";
  }
}

/** Reads one artifact of the package, relative to its root
 * ("manifest.json", "plural-rules.json", "calendars/en.json", …) and
 * returns its exact bytes as a string. Supplied by the runtime entry
 * points (node: the filesystem; tests: the fixture copy). */
export type CldrReader = (path: string) => string;

export const LIST_TYPES: Record<string, string> = {
  "and": "standard",
  "or": "or",
  "unit": "unit",
};

const NO_DATA_MESSAGE =
  "no CLDR data available — install the rhoella-cldr package " +
  "(npm install rhoella-cldr; the node entry discovers it) or point " +
  "the loader at a package directory with useCldrData / RHOELLA_CLDR_DATA";

interface Manifest {
  cldr_release: string;
  locales: string[];
  artifacts: Record<string, { sha256: string; bytes: number }>;
}

let reader: CldrReader | null = null;
let manifest: Manifest | null = null;
const artifacts = new Map<string, unknown>();
let calendarLocales: string[] | null = null;
let displayNamesLocales: string[] | null = null;
let unitsLocales: string[] | null = null;
let listLocales: string[] | null = null;
let rbnfLocales: string[] | null = null;
const groups = new Map<string, Group>();

/** Supplies the data source (a directory reader, e.g. from rhoella-cldr),
 * or null to detach it. Resets all caches: the next read re-verifies
 * the seal. */
export function useCldrData(read: CldrReader | null): void {
  reader = read;
  manifest = null;
  artifacts.clear();
  calendarLocales = null;
  displayNamesLocales = null;
  unitsLocales = null;
  listLocales = null;
  rbnfLocales = null;
  groups.clear();
}

/** Detaches the data source: the locale functions raise CldrError
 * until a new source is supplied (the core Fluent functions are
 * unaffected). */
export function clearCldrData(): void {
  useCldrData(null);
}

/** True when a data source is attached. */
export function cldrDataAvailable(): boolean {
  return reader !== null;
}

function requireReader(): CldrReader {
  if (reader === null) throw new CldrError(NO_DATA_MESSAGE);
  return reader;
}

export const Cldr = {
  /** The pinned CLDR release the package was baked from. */
  release(): string {
    return Cldr.manifest().cldr_release;
  },

  /** The locale set the package carries. */
  locales(): string[] {
    return Cldr.manifest().locales;
  },

  /** The plural rule table for a locale ({"one": "i = 1 and v = 0",
   * …} in CLDR evaluation order), cardinal by default; null when the
   * locale is not in the package (the caller falls back to "other"). */
  pluralRules(locale: string, type: "cardinal" | "ordinal" = "cardinal"):
    Record<string, string> | null {
    const table = loadArtifact("plural-rules.json") as Record<string,
      Record<string, Record<string, string>> | undefined>;
    const rules = table[type];
    if (!rules) return null;
    const key = resolve(locale, Object.keys(rules));
    return key !== null ? rules[key] ?? null : null;
  },

  /** The gregorian calendar symbol tables for a locale (months, days,
   * dayPeriods — wide/abbreviated contexts, CLDR keys). */
  calendarSymbols(locale: string): Record<string, unknown> | null {
    const key = resolve(locale, Cldr.calendarLocales());
    if (!key) return null;
    return (loadArtifact(`calendars/${key}.json`) as
      Record<string, Record<string, unknown>>)["gregorian"];
  },

  /** The display name for a code (language, script or territory) in a
   * locale (rhoella#39), or null for a code/locale the package lacks —
   * the locale-function fallback law. */
  displayName(
    code: string,
    locale: string,
    kind: "language" | "script" | "territory" | "languages" | "scripts" | "territories" = "language",
  ): string | null {
    const table = {
      language: "languages", languages: "languages",
      script: "scripts", scripts: "scripts",
      territory: "territories", territories: "territories",
    }[kind];
    if (!table) throw new CldrError(`unknown display-name kind ${JSON.stringify(kind)}`);
    const key = resolve(locale, Cldr.displayNameLocales());
    if (!key) return null;
    const entries = (loadArtifact(`display-names/${key}.json`) as
      Record<string, Record<string, string> | undefined>)[table];
    return entries?.[code] ?? null;
  },

  /** The unit display name for a CLDR unit id in a locale and form
   * (rhoella#40): unitName("length-kilometer", "fr") → "kilomètres".
   * form is "long" (default) / "short" / "narrow". A unit missing its
   * display name raises CldrError — never an English fallback; null
   * for locales the package lacks. */
  unitName(
    unit: string,
    locale = "en-US",
    form: "long" | "short" | "narrow" = "long",
  ): string | null {
    const record = unitRecord(unit, locale, form);
    if (record === null) return null;
    const name = record["displayName"];
    if (typeof name !== "string") {
      throw new CldrError(
        `no display name for unit ${JSON.stringify(unit)} (form ${JSON.stringify(form)})`,
      );
    }
    return name;
  },

  /** The pluralized unit pattern for a count (rhoella#40): the pattern
   * with the {0} placeholder, keyed by the count's CLDR plural
   * category. A unit the package does not carry raises CldrError —
   * never an English fallback; null for locales the package lacks. */
  unitPattern(
    unit: string,
    count: string | number,
    locale = "en-US",
    form: "long" | "short" | "narrow" = "long",
  ): string | null {
    const record = unitRecord(unit, locale, form);
    if (record === null) return null;
    const patterns = (record["patterns"] ?? {}) as Record<string, string>;
    const category = PluralRules.category(count, locale, "cardinal");
    const pattern = patterns[category] ?? patterns["other"];
    if (typeof pattern !== "string") {
      throw new CldrError(
        `no unit pattern for unit ${JSON.stringify(unit)} ` +
        `(category ${JSON.stringify(category)}, form ${JSON.stringify(form)})`,
      );
    }
    return pattern;
  },

  /** The compound unit pattern for a form (rhoella#40): kind is "per",
   * "times", "power2" or "power3". A kind the form lacks raises
   * CldrError; null for locales the package lacks. */
  unitCompoundPattern(
    kind: string,
    locale = "en-US",
    form: "long" | "short" | "narrow" = "long",
  ): string | null {
    const formKey = unitForm(form);
    const key = resolve(locale, Cldr.unitLocales());
    if (key === null) return null;
    const artifact = loadArtifact(`units/${key}.json`) as {
      compound?: Record<string, Record<string, unknown>>;
    };
    const table = artifact.compound?.[formKey] ?? {};
    const pattern = table[kind];
    if (typeof pattern !== "string") {
      throw new CldrError(
        `no compound unit pattern ${JSON.stringify(kind)} ` +
        `(available: ${Object.keys(table).join(", ")})`,
      );
    }
    return pattern;
  },

  /** The baked listPattern tables ({locale => {"types" => …}}) —
   * the catalog-addressable data surface behind list(). */
  listPatterns(): Record<string, { types: Record<string, Record<string, string>> }> {
    return (loadArtifact("list-patterns.json") as {
      locales: Record<string, { types: Record<string, Record<string, string>> }>;
    })["locales"];
  },

  /** The number-symbol record for a locale (rhoella-cldr#1): the
   * decimal/group/plus/minus/percent signs, minimumGroupingDigits and
   * the decimal pattern — the per-locale symbol set number formatting
   * needs (the plurimath surface). null for locales the package
   * lacks (the fallback law, like plurals). */
  numberSymbols(locale: string): Record<string, unknown> | null {
    const table = (loadArtifact("number-symbols.json") as {
      locales: Record<string, Record<string, unknown>>;
    })["locales"];
    const key = resolve(locale, Object.keys(table));
    return key !== null ? table[key] ?? null : null;
  },

  /** The number config for a locale (rhoella#35 — the one number surface
   * the engine keeps; numbers render in plurimath): the record above with
   * the decimal pattern under "patterns" and the grouping sizes read off
   * it — primary is the rightmost group, secondary the one before it when
   * it is a fixed size ("#,##,##0.###" → 3 / 2; "#,##0.###" → 3 / null) —
   * and minimumGroupingDigits as a number. null for locales the package
   * lacks. */
  numberFormat(locale: string): Record<string, unknown> | null {
    const record = this.numberSymbols(locale);
    if (record === null) return null;
    const pattern = (record["decimal_pattern"] ?? null) as string | null;
    const { decimal_pattern: _pattern, ...rest } = record;
    return {
      ...rest,
      minimum_grouping_digits: Number(record["minimum_grouping_digits"] ?? 0),
      patterns: { decimal: pattern },
      grouping: groupingSizes(pattern ?? ""),
    };
  },

  /** Join already-localized items with the locale's listPattern
   * (start/middle/end/"2" composition). Locales or types the package
   * lacks fall back to the bare ", " join — the same fallback law as
   * plurals. */
  list(
    items: unknown[],
    options: { locale?: string; conj?: string; style?: string } = {},
  ): string {
    const locale = options.locale ?? "en-US";
    const conj = options.conj ?? "and";
    const style = options.style ?? "standard";
    if (style !== "standard") {
      throw new CldrError(`unknown list style ${JSON.stringify(style)}`);
    }
    const type = LIST_TYPES[conj];
    if (!type) {
      throw new CldrError(`unknown list conjunction ${JSON.stringify(conj)}`);
    }
    const key = resolve(locale, Cldr.listLocales());
    const patterns = key
      ? Cldr.listPatterns()[key]?.["types"]?.[type]
      : undefined;
    if (!patterns) return items.join(", ");
    return composeList(items.map(String), patterns);
  },

  /** Spell a number with the locale's RBNF rules. `ruleset` accepts
   * the surface names ("spellout-cardinal" — the locale's citation
   * cardinal as resolved into the artifact's roles) or an explicit
   * ruleset name from the baked groups. */
  spellout(
    number: number,
    options: { locale?: string; ruleset?: string } = {},
  ): string {
    return formatRbnf(number, options.locale ?? "en-US",
      options.ruleset ?? "spellout-cardinal", "cardinal");
  },

  /** The ordinal surface; the artifact's ordinal role is the locale's
   * citation ordinal (masculine where CLDR genders them). */
  ordinal(
    number: number,
    options: { locale?: string; ruleset?: string } = {},
  ): string {
    return formatRbnf(number, options.locale ?? "en-US",
      options.ruleset ?? "spellout-ordinal", "ordinal");
  },

  /** The raw (frozen) rbnf artifact for a locale: roles + the full
   * SpelloutRules/OrdinalRules groups. */
  rbnf(locale: string): Record<string, unknown> | null {
    const key = resolve(locale, Cldr.rbnfLocales());
    if (!key) return null;
    return loadArtifact(`rbnf/${key}.json`) as Record<string, unknown>;
  },

  /** Verify every artifact in the seal (CI gate — no network, no
   * re-bake; also exercised on every load). */
  verify(): boolean {
    const manifest = Cldr.manifest();
    for (const path of Object.keys(manifest.artifacts)) loadArtifact(path);
    return true;
  },

  manifest(): Manifest {
    if (manifest === null) {
      const read = requireReader();
      manifest = JSON.parse(read("manifest.json")) as Manifest;
    }
    return manifest;
  },

  calendarLocales(): string[] {
    if (calendarLocales === null) {
      calendarLocales = artifactLocaleKeys(/^calendars\/(.+)\.json$/);
    }
    return calendarLocales;
  },

  displayNameLocales(): string[] {
    if (displayNamesLocales === null) {
      displayNamesLocales = artifactLocaleKeys(/^display-names\/(.+)\.json$/)
        .filter((key) => key !== "manifest");
    }
    return displayNamesLocales;
  },

  unitLocales(): string[] {
    if (unitsLocales === null) {
      unitsLocales = artifactLocaleKeys(/^units\/(.+)\.json$/)
        .filter((key) => key !== "manifest");
    }
    return unitsLocales;
  },

  listLocales(): string[] {
    if (listLocales === null) listLocales = Object.keys(Cldr.listPatterns());
    return listLocales;
  },

  rbnfLocales(): string[] {
    if (rbnfLocales === null) {
      rbnfLocales = artifactLocaleKeys(/^rbnf\/(.+)\.json$/);
    }
    return rbnfLocales;
  },
};

function artifactLocaleKeys(pattern: RegExp): string[] {
  const keys: string[] = [];
  for (const path of Object.keys(Cldr.manifest().artifacts)) {
    const m = pattern.exec(path);
    if (m) keys.push(m[1]);
  }
  return keys;
}

/** ListPattern composition (CLDR): two items use the "2" pair
 * (falling back to start); more items nest end, then middle, with
 * start at the head. */
function composeList(items: string[], patterns: Record<string, string>): string {
  switch (items.length) {
    case 0: return "";
    case 1: return items[0];
    default: return buildListLevel(items, patterns, items.length === 2 ? "2" : "end");
  }
}

function buildListLevel(
  items: string[],
  patterns: Record<string, string>,
  level: string,
): string {
  if (items.length === 2) {
    return formatPair(items[0], items[1], patterns[level] ?? patterns["start"]);
  }
  const head = buildListLevel(
    items.slice(0, items.length - 1),
    patterns,
    items.length === 3 ? "start" : "middle",
  );
  return formatPair(head, items[items.length - 1], patterns[level] ?? patterns["middle"]);
}

function formatPair(first: string, second: string, pattern: string): string {
  return pattern.split("{0}").join(first).split("{1}").join(second);
}

function loadArtifact(path: string): unknown {
  const cached = artifacts.get(path);
  if (cached !== undefined) return cached;
  const read = requireReader();
  const entry = Cldr.manifest().artifacts[path];
  if (!entry) {
    throw new CldrError(
      `artifact ${JSON.stringify(path)} is not in the package manifest`);
  }
  const content = read(path);
  const actual = sha256Hex(content);
  if (actual !== entry.sha256) {
    throw new CldrError(
      `checksum mismatch for ${JSON.stringify(path)}: expected ` +
      `${entry.sha256}, got ${actual} — the sealed package was ` +
      `modified; restore it from the rhoella-cldr release`);
  }
  const parsed = deepFreeze(JSON.parse(content));
  artifacts.set(path, parsed);
  return parsed;
}

/** Locale resolution: exact key first, then subtags stripped from
 * the right ("en-US" → "en"; "zh-Hant-TW" → "zh-Hant" → "zh"). */
function resolve(locale: string, available: string[]): string | null {
  const parts = String(locale).replace(/_/g, "-").split("-");
  while (parts.length !== 0) {
    const candidate = parts.join("-");
    if (available.includes(candidate)) return candidate;
    parts.pop();
  }
  return null;
}

function unitForm(form: string): "long" | "short" | "narrow" {
  if (form === "long" || form === "short" || form === "narrow") return form;
  throw new CldrError(`unknown unit form ${JSON.stringify(form)}`);
}

/** The unit record for a locale and form; null for an unknown locale,
 * loud CldrError for a unit the package does not carry. */
function unitRecord(
  unit: string,
  locale: string,
  form: string,
): Record<string, unknown> | null {
  const formKey = unitForm(form);
  const key = resolve(locale, Cldr.unitLocales());
  if (key === null) return null;
  const artifact = loadArtifact(`units/${key}.json`) as {
    forms?: Record<string, Record<string, Record<string, unknown>>>;
  };
  const record = artifact.forms?.[formKey]?.[unit];
  if (record === undefined) {
    throw new CldrError(
      `the package carries no unit ${JSON.stringify(unit)} ` +
      `(form ${JSON.stringify(formKey)}, locale ${JSON.stringify(key)})`,
    );
  }
  return record;
}

/** The grouping sizes read off a CLDR decimal pattern (rhoella#35): the
 * digit runs separated by commas in the integer part, counted from the
 * right — the last run is the primary size, the one before it the
 * secondary size when it is a fixed size (a lone "#" is "the rest"). */
function groupingSizes(pattern: string): { primary: number | null; secondary: number | null } {
  const runs = (pattern.split(".")[0] ?? "").split(",")
    .map((run) => run.replace(/[^#0]/g, "").length);
  const secondary = runs.length > 1 && runs[runs.length - 2] > 1 ? runs[runs.length - 2] : null;
  return { primary: runs.length > 0 ? runs[runs.length - 1] : null, secondary };
}

/** RBNF rendering through the baked rules: the surface names map to
 * the artifact's roles ("SpelloutRules/spellout-cardinal" paths —
 * the bake resolved the citation ruleset per locale); any other
 * name is looked up explicitly across OrdinalRules then
 * SpelloutRules by CLDR name (leading % prefixes stripped). */
function formatRbnf(
  number: number,
  locale: string,
  ruleset: string,
  role: "cardinal" | "ordinal",
): string {
  const data = Cldr.rbnf(locale) as Record<string, Record<string, unknown>> | null;
  if (!data) throw new CldrError(noLocaleMessage(locale, "rbnf"));
  const path = rolesAndGroups(data, ruleset, role);
  const slash = path.indexOf("/");
  const groupName = path.slice(0, slash);
  const setName = path.slice(slash + 1);
  const cacheKey = `${locale}/${groupName}`;
  let group = groups.get(cacheKey);
  if (group === undefined) {
    group = new Group(data[groupName] as Record<string, Record<string, string>>, locale);
    groups.set(cacheKey, group);
  }
  return group.formatNumber(number, setName);
}

function rolesAndGroups(
  data: Record<string, Record<string, unknown>>,
  ruleset: string,
  role: string,
): string {
  const roles = data["roles"] as Record<string, string>;
  if (ruleset === `spellout-${role}` && roles[role]) return roles[role];
  for (const groupName of ["OrdinalRules", "SpelloutRules"]) {
    const group = data[groupName] as Record<string, unknown> | undefined;
    if (!group) continue;
    for (const key of Object.keys(group)) {
      if (stripKey(key) === ruleset) return `${groupName}/${key}`;
    }
  }
  throw new CldrError(
    `ruleset ${JSON.stringify(ruleset)} not found for this locale ` +
    `(roles: ${JSON.stringify(roles)})`);
}

function stripKey(key: string): string {
  return key.replace(/^%/, "").replace(/^%/, "");
}

function noLocaleMessage(locale: string, kind: string): string {
  return (
    `no baked ${kind} data for locale ${JSON.stringify(locale)} (package ` +
    `carries: ${Cldr.locales().join(", ")}; extend LOCALES in ` +
    `tools/bake_cldr.rb and re-bake)`
  );
}

function deepFreeze(obj: unknown): unknown {
  if (Array.isArray(obj)) {
    obj.forEach(deepFreeze);
    return Object.freeze(obj);
  }
  if (obj !== null && typeof obj === "object") {
    for (const value of Object.values(obj)) deepFreeze(value);
    return Object.freeze(obj);
  }
  return obj;
}
