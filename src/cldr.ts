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
import { Data } from "./data.js";
import type { CldrManifest, CldrReader } from "./data.js";
import { Context } from "./context.js";

/** Raised by the sealed CLDR package when it cannot serve a request
 * (no data installed, a locale or ruleset the package does not carry,
 * a checksum mismatch against the manifest seal). */
export class CldrError extends FluentError {
  constructor(message: string) {
    super(message);
    this.name = "CldrError";
  }
}

export type { CldrReader } from "./data.js";

export const LIST_TYPES: Record<string, string> = {
  "and": "standard",
  "or": "or",
  "unit": "unit",
};

const NO_DATA_MESSAGE =
  "no CLDR data available — install the rhoella-cldr package " +
  "(npm install rhoella-cldr; the node entry discovers it) or point " +
  "the loader at a package directory with useCldrData / RHOELLA_CLDR_DATA";

/** Supplies the data source (a directory reader, e.g. from rhoella-cldr),
 * or null to detach it. Resets BOTH layers — the read-only data (the
 * manifest, the artifacts, the locale indexes) and the state compiled
 * from it (the RBNF rule groups): the next read re-verifies the seal. */
export function useCldrData(read: CldrReader | null): void {
  Data.reset();
  Context.reset();
  Data.reader = read;
}

/** Detaches the data source: the locale functions raise CldrError
 * until a new source is supplied (the core Fluent functions are
 * unaffected). */
export function clearCldrData(): void {
  useCldrData(null);
}

/** True when a data source is attached. */
export function cldrDataAvailable(): boolean {
  return Data.reader !== null;
}

function requireReader(): CldrReader {
  if (Data.reader === null) throw new CldrError(NO_DATA_MESSAGE);
  return Data.reader;
}

const UNIT_FORMS: string[] = ["long", "short", "narrow"];
const LIST_STYLES: string[] = ["standard", "short", "narrow"];
const DURATION_TYPES: string[] = ["hm", "hms", "ms"];
const COORDINATE_DIRECTIONS: string[] = ["east", "north", "south", "west"];
const CURRENCY_FORMS: string[] = ["standard", "narrow"];
const DATE_KINDS: string[] = ["date", "time", "datetime"];
const DATE_WIDTHS: string[] = ["full", "long", "medium", "short"];
const DATE_FIELDS: string[] = ["year", "quarter", "month", "week", "day", "weekday", "hour", "minute", "second"];
const RELATIVE_DIRECTIONS: string[] = ["future", "past"];
const UNIT_COMPOUNDS: string[] = ["per", "times", "power2", "power3"];
const COUNTED_COMPOUNDS: string[] = ["power2", "power3"];
const PLURAL_CATEGORIES: string[] = ["zero", "one", "two", "few", "many", "other"];
/** The calendar ids the package bakes (rhoella/rhoella#169): gregorian
 * plus the sixteen non-gregorian CLDR calendars. */
export const CALENDARS: string[] = [
  "gregorian",
  "buddhist",
  "chinese",
  "coptic",
  "dangi",
  "ethiopic",
  "ethiopic-amete-alem",
  "hebrew",
  "indian",
  "islamic",
  "islamic-civil",
  "islamic-rgsa",
  "islamic-tbla",
  "islamic-umalqura",
  "japanese",
  "persian",
  "roc",
];

/** The time-zone name widths and kinds the package bakes (rhoella/rhoella#184). */
export const TIME_ZONE_WIDTHS: string[] = ["long", "short"];
export const TIME_ZONE_KINDS: string[] = ["generic", "standard", "daylight"];

/** The unit preference categories the package bakes (rhoella/rhoella#202). */
export const UNIT_PREFERENCE_CATEGORIES: string[] = [
  "area",
  "concentration",
  "consumption",
  "duration",
  "energy",
  "force",
  "length",
  "mass",
  "mass-density",
  "power",
  "pressure",
  "speed",
  "temperature",
  "volume",
  "year-duration",
];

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

  /** The CLDR plural category for a range (rhoella/rhoella#187): the
   * TR35 plural-ranges table maps a <start, end> plural-category pair
   * to the category of the range. Each of start/end is a number (the
   * category derives through the plural rules) or a category name; a
   * pair the table omits — or a locale the table does not carry —
   * falls to the TR35 default: the end category. */
  pluralRange(start: string | number, end: string | number, locale = "en-US"): string {
    const startCategory = Cldr.countCategory(start, locale);
    const endCategory = Cldr.countCategory(end, locale);
    const artifact = loadArtifact("plural-ranges.json") as {
      locales?: Record<string, Record<string, string>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    const record = key !== null ? locales[key] : undefined;
    return record?.[`${startCategory}+${endCategory}`] ?? endCategory;
  },

  /** The week vocabulary for a locale (rhoella/rhoella#190): the
   * resolved weekData record — region, first_day, min_days,
   * weekend_start, weekend_end and week_of_preference — through the
   * locale ladder. Null for a locale the package lacks. */
  weekData(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("week-data.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The measurement vocabulary for a locale (rhoella/rhoella#212): the
   * territory-resolved measurementData record — region, measurement_system
   * (metric/US/UK), temperature_system (the temperature-category override
   * where CLDR gives one) and paper_size (A4/US-Letter) — through the
   * locale ladder. Null for a locale the package lacks. */
  measurementData(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("measurement-data.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The locale layout facts (rhoella/rhoella#259): character_order
   * (left-to-right / right-to-left) and line_order (top-to-bottom),
   * through the locale ladder. Null for a locale the package lacks. */
  localeLayout(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("layout.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The context transforms for a locale (rhoella/rhoella#256): the
   * usage -> context -> transform map. The locales whose ladder declares
   * none take {}; null for a locale the package lacks. */
  contextTransforms(locale = "en-US"): Record<string, Record<string, string>> | null {
    const artifact = loadArtifact("context-transforms.json") as {
      locales?: Record<string, Record<string, Record<string, string>>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** One context transform (rhoella/rhoella#256): the transform for a
   * usage in a context ("stand_alone" / "ui_list_or_menu"). Null when
   * the locale, usage or context has no entry. */
  contextTransform(locale: string, usage: string, context: string): string | null {
    const transforms = Cldr.contextTransforms(locale);
    return transforms?.[usage]?.[context] ?? null;
  },

  /** The character labels for a locale (rhoella/rhoella#257): the
   * {labels, patterns} record. Null for a locale the package lacks. */
  characterLabels(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("character-labels.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** One character label (rhoella/rhoella#257); null for an unknown
   * key or locale. */
  characterLabel(locale: string, key: string): string | null {
    const labels = Cldr.characterLabels(locale) as
      | { labels?: Record<string, string> }
      | null;
    return labels?.labels?.[key] ?? null;
  },

  /** One character-label pattern (rhoella/rhoella#257); null unknown. */
  characterLabelPattern(locale: string, key: string): string | null {
    const labels = Cldr.characterLabels(locale) as
      | { patterns?: Record<string, string> }
      | null;
    return labels?.patterns?.[key] ?? null;
  },

  /** The typographic names for a locale (rhoella/rhoella#258): the
   * axis_names / style_names / feature_names record. Null for a locale
   * the package lacks. */
  typographicNames(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("typographic-names.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** One typographic name (rhoella/rhoella#258): an axis, style or
   * feature code. Null for an unknown code or locale. */
  typographicName(locale: string, code: string): string | null {
    const names = Cldr.typographicNames(locale) as
      | {
          axis_names?: Record<string, string>;
          style_names?: Record<string, string>;
          feature_names?: Record<string, string>;
        }
      | null;
    if (!names) return null;
    return (
      names.axis_names?.[code] ??
      names.style_names?.[code] ??
      names.feature_names?.[code] ??
      null
    );
  },

  /** The exemplar character sets for a locale (rhoella/rhoella#255):
   * the characters record (exemplar_characters, auxiliary, index, …).
   * Null for a locale the package lacks. */
  exemplarCharacters(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("exemplar-characters.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The compact decimal patterns for a locale (rhoella/rhoella#254): the
   * short/long magnitude maps — {style: {magnitude: {count: pattern}}}.
   * Null for a locale the package lacks. */
  compactDecimalFormats(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("compact-decimals.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** One compact decimal pattern (rhoella/rhoella#254): the pattern for a
   * magnitude, a count key (a plural category or CLDR's literal "1"
   * exception) and a style. The count falls back to other; null for an
   * unknown style, magnitude or locale. */
  compactDecimalPattern(
    locale: string,
    magnitude: string | number,
    count = "other",
    style = "short",
  ): string | null {
    const formats = Cldr.compactDecimalFormats(locale) as
      | Record<string, Record<string, Record<string, string>>>
      | null;
    const entry = formats?.[style]?.[String(magnitude)];
    if (!entry) return null;
    return entry[count] ?? entry.other ?? null;
  },

  /** The currency spacing rules for a locale (rhoella/rhoella#260): the
   * before_currency / after_currency records. Null for a locale the
   * package lacks. */
  currencySpacing(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("currency-spacing.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The per-numbering-system symbol record for a locale
   * (rhoella/rhoella#262). Null for an unknown system or locale. */
  numberSymbolsFor(locale: string, numberingSystem = "latn"): Record<string, unknown> | null {
    const artifact = loadArtifact("numbering-system-symbols.json") as {
      locales?: Record<string, Record<string, Record<string, unknown>>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    if (key === null) return null;
    return locales[key]?.[numberingSystem] ?? null;
  },

  /** The CLDR regional-grouping scope table (rhoella/rhoella#261): the
   * ordered rgPath declarations from the supplemental rgScope.xml (an
   * XML-only supplemental, not in cldr-json). */
  rgScope(): string[] {
    const artifact = loadArtifact("rg-scope.json") as { paths?: string[] };
    return artifact.paths ?? [];
  },  /** The canonicalized locale id (rhoella/rhoella#215): TR35 Annex C —
   * the syntax canonicalization, the BCP47 legacy-rule replacement, the
   * ordered Alias Rules loop (iw -> he, sh -> sr-Latn, en-UK -> en-GB,
   * ...) and the Territory Exception. The plain
   * language-script-region-variants id; extensions are out of scope. */
  canonicalLocale(locale = "en-US"): string {
    const artifact = loadArtifact("locale-aliases.json") as {
      legacy?: Record<string, string>;
      rules?: Array<{ type: Record<string, string[]>; repl: Record<string, string[]> }>;
    };
    const raw = String(locale).replace(/_/g, "-");
    const legacy = artifact.legacy ?? {};
    const lowered = raw.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(legacy, lowered)) return legacy[lowered];
    const fields = canonicalFields(raw);
    if (fields === null) return raw;
    const likelyArtifact = loadArtifact("likely-subtags.json") as {
      likely_subtags?: Record<string, string>;
    };
    const likely = likelyArtifact.likely_subtags ?? {};
    const rules = artifact.rules ?? [];
    for (let i = 0; i < 20; i += 1) {
      const rule = rules.find((candidate) => aliasRuleMatches(candidate, fields));
      if (!rule) break;
      applyAliasRule(rule, fields, likely);
    }
    return canonicalId(fields);
  },

  /** The numbering-system registry record for a code (rhoella/rhoella#218):
   * {type: "numeric", digits} for the numeric systems or
   * {type: "algorithmic", rules} for the algorithmic ones. Null for an
   * unknown code. */
  numberingSystem(code: string): Record<string, unknown> | null {
    const artifact = loadArtifact("numbering-systems.json") as {
      systems?: Record<string, Record<string, unknown>>;
    };
    const systems = artifact.systems ?? {};
    return Object.prototype.hasOwnProperty.call(systems, code) ? systems[code] ?? null : null;
  },

  /** The whole numbering-system registry (rhoella/rhoella#218): the 97
   * CLDR systems keyed by code (78 numeric, 19 algorithmic). */
  numberingSystems(): Record<string, Record<string, unknown>> {
    const artifact = loadArtifact("numbering-systems.json") as {
      systems?: Record<string, Record<string, unknown>>;
    };
    return artifact.systems ?? {};
  },

  /** The locale's default numbering system (rhoella/rhoella#218): the
   * defaultNumberingSystem id through the locale ladder. Null for a locale
   * the package lacks. */
  defaultNumberingSystem(locale = "en-US"): string | null {
    const artifact = loadArtifact("numbering-systems.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    const record = key !== null ? locales[key] : undefined;
    return record ? ((record.default_numbering_system as string) ?? null) : null;
  },

  /** The locale's alternative numbering systems (rhoella/rhoella#218): the
   * otherNumberingSystems map (native / traditional / finance). Null for a
   * locale the package lacks. */
  otherNumberingSystems(locale = "en-US"): Record<string, string> | null {
    const artifact = loadArtifact("numbering-systems.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    const record = key !== null ? locales[key] : undefined;
    return record
      ? ((record.other_numbering_systems as Record<string, string>) ?? null)
      : null;
  },

  /** The territory containment record for a code (rhoella/rhoella#221): the
   * container record — contains, the grouping/deprecated status child lists
   * and is_grouping on the six grouping containers (003, 202, 419, EU, EZ,
   * UN). Null for a code that is not a container. */
  territoryContainment(code: string): Record<string, unknown> | null {
    const artifact = loadArtifact("territory-containment.json") as {
      containers?: Record<string, Record<string, unknown>>;
    };
    const containers = artifact.containers ?? {};
    return Object.prototype.hasOwnProperty.call(containers, code)
      ? containers[code] ?? null
      : null;
  },

  /** The codes a territory container contains (rhoella/rhoella#221): the
   * record's contains list. Null for a code that is not a container. */
  territoryContains(code: string): string[] | null {
    const artifact = loadArtifact("territory-containment.json") as {
      containers?: Record<string, Record<string, unknown>>;
    };
    const containers = artifact.containers ?? {};
    const record = Object.prototype.hasOwnProperty.call(containers, code)
      ? containers[code]
      : undefined;
    return record ? ((record.contains as string[]) ?? null) : null;
  },

  /** The containers a territory code is contained in (rhoella/rhoella#221):
   * the inverse of the containment map, sorted; empty for a code no
   * container carries. */
  territoryContainers(code: string): string[] {
    const artifact = loadArtifact("territory-containment.json") as {
      containers?: Record<string, { contains?: string[] }>;
    };
    const containers = artifact.containers ?? {};
    return Object.keys(containers)
      .filter((key) => (containers[key].contains ?? []).includes(code))
      .sort();
  },

  /** The Windows time zone mapping for a Windows zone id (rhoella/rhoella#224):
   * the IANA time zone ids for the territory — the territory's entry when
   * present, else the 001 default. Null for an unknown Windows zone name. */
  windowsZone(windowsId: string, territory = "001"): string[] | null {
    const artifact = loadArtifact("windows-zones.json") as {
      zones?: Record<string, Record<string, string[]>>;
    };
    const zones = artifact.zones ?? {};
    const records = Object.prototype.hasOwnProperty.call(zones, windowsId)
      ? zones[windowsId]
      : undefined;
    if (!records) return null;
    return records[territory] ?? records["001"] ?? null;
  },

  /** The whole Windows time zone mapping registry (rhoella/rhoella#224):
   * Windows zone name → {territory → [IANA ids]} over the 142 zones. */
  windowsZones(): Record<string, Record<string, string[]>> {
    const artifact = loadArtifact("windows-zones.json") as {
      zones?: Record<string, Record<string, string[]>>;
    };
    return artifact.zones ?? {};
  },

  /** The Windows zone name of an IANA time zone id (rhoella/rhoella#224):
   * the reverse of the mapping — America/New_York → Eastern Standard Time.
   * Null for an unknown IANA id. */
  windowsZoneName(ianaId: string): string | null {
    const artifact = loadArtifact("windows-zones.json") as {
      zones?: Record<string, Record<string, string[]>>;
    };
    const zones = artifact.zones ?? {};
    for (const [windowsId, records] of Object.entries(zones)) {
      for (const ids of Object.values(records)) {
        if (ids.includes(ianaId)) return windowsId;
      }
    }
    return null;
  },

  /** The subdivision containment record for a code (rhoella/rhoella#227):
   * the container code's contained subdivision codes — GB → [gbeng, gbnir,
   * gbsct, gbwls]; aznx → [azbab, ...]. Null for an unknown code. */
  subdivisionContains(code: string): string[] | null {
    const artifact = loadArtifact("subdivision-containment.json") as {
      containers?: Record<string, string[]>;
    };
    const containers = artifact.containers ?? {};
    return Object.prototype.hasOwnProperty.call(containers, code)
      ? containers[code] ?? null
      : null;
  },

  /** The container of a subdivision code (rhoella/rhoella#227): the unique
   * reverse lookup — usak → US; azbab → aznx. Null for an unknown
   * subdivision code. */
  subdivisionContainer(code: string): string | null {
    const artifact = loadArtifact("subdivision-containment.json") as {
      containers?: Record<string, string[]>;
    };
    const containers = artifact.containers ?? {};
    for (const [container, subdivisions] of Object.entries(containers)) {
      if (subdivisions.includes(code)) return container;
    }
    return null;
  },

  /** The whole subdivision containment registry (rhoella/rhoella#227):
   * container code → [subdivision codes] over the 413 containers. */
  subdivisionContainment(): Record<string, string[]> {
    const artifact = loadArtifact("subdivision-containment.json") as {
      containers?: Record<string, string[]>;
    };
    return artifact.containers ?? {};
  },

  /** The character fallback record for a code point (rhoella/rhoella#230):
   * the ordered substitute strings for a U+XXXX code point — U+00AD →
   * ["-"]; U+2015 → ["—", "-"]; U+00A9 → ["(C)"]. Null for an unknown
   * code point. */
  characterFallback(code: string): string[] | null {
    const artifact = loadArtifact("character-fallbacks.json") as {
      fallbacks?: Record<string, string[]>;
    };
    const fallbacks = artifact.fallbacks ?? {};
    return Object.prototype.hasOwnProperty.call(fallbacks, code)
      ? fallbacks[code] ?? null
      : null;
  },

  /** The whole character fallback registry (rhoella/rhoella#230): the 169
   * code points → ordered substitute strings. */
  characterFallbacks(): Record<string, string[]> {
    const artifact = loadArtifact("character-fallbacks.json") as {
      fallbacks?: Record<string, string[]>;
    };
    return artifact.fallbacks ?? {};
  },

  /** The language-matching data record (rhoella/rhoella#233): the whole
   * baked language-matching resource — paradigm_locales, match_variables,
   * match_variable_regions and the 381 language_match rules. */
  languageMatching(): Record<string, unknown> {
    return loadArtifact("language-matching.json") as Record<string, unknown>;
  },

  /** The language-matching distance (rhoella/rhoella#233): TR35's matching
   * distance (MD) between a desired and a supported locale over the
   * written language-matching table — the maximized locales compared per
   * subtag (language, script, region). */
  languageMatchDistance(desired: string, supported: string): number {
    const data = loadArtifact("language-matching.json") as {
      language_match?: Array<Record<string, unknown>>;
      match_variable_regions?: Record<string, string[]>;
    };
    const likelyArtifact = loadArtifact("likely-subtags.json") as {
      likely_subtags?: Record<string, string>;
    };
    const likely = likelyArtifact.likely_subtags ?? {};
    const desiredFields = languageMatchFields(desired, likely);
    const supportedFields = languageMatchFields(supported, likely);
    const rules = data.language_match ?? [];
    const regions = data.match_variable_regions ?? {};
    let distance = 0;
    for (let level = 0; level < 3; level += 1) {
      if (desiredFields[level] === supportedFields[level]) continue;
      const rule = rules.find(
        (candidate) =>
          String(candidate.desired ?? "").split("-").length - 1 === level &&
          languageMatchRuleMatches(candidate, desiredFields, supportedFields, regions),
      );
      if (rule) distance += Number(rule.distance ?? 0);
    }
    return distance;
  },

  /** The grammatical-features data record (rhoella/rhoella#236): the whole
   * baked grammatical-features resource — the 61 nominal-target locale
   * records, the three derivation records (und, de, fr) and the 55-locale
   * person-list gender policy. */
  grammaticalData(): Record<string, unknown> {
    return loadArtifact("grammatical-features.json") as Record<string, unknown>;
  },

  /** The nominal grammatical-feature record for a locale
   * (rhoella/rhoella#236): grammatical_case / grammatical_gender /
   * grammatical_definiteness value lists and the units scope restricted
   * lists under units, through the locale ladder. Null for an unknown
   * locale; {} for the featureless locales. */
  grammaticalFeatures(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("grammatical-features.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The grammatical derivation rules for a locale (rhoella/rhoella#236):
   * derive_compound / derive_component — the locale's own record where
   * CLDR carries one (de, fr), else the root und record. */
  grammaticalDerivations(locale = "en-US"): Record<string, unknown> {
    const artifact = loadArtifact("grammatical-features.json") as {
      derivations?: Record<string, Record<string, unknown>>;
    };
    const derivations = artifact.derivations ?? {};
    const key = resolve(locale, Object.keys(derivations));
    const record = key !== null ? derivations[key] : derivations["und"];
    return record ?? derivations["und"] ?? {};
  },

  /** The person-list gender policy for a locale (rhoella/rhoella#236):
   * neutral / mixedNeutral / maleTaints through the locale ladder
   * (zh-Hant included). Null for a locale the table lacks. */
  personListGender(locale = "en-US"): string | null {
    const artifact = loadArtifact("grammatical-features.json") as {
      person_list_gender?: Record<string, string>;
    };
    const table = artifact.person_list_gender ?? {};
    const key = resolve(locale, Object.keys(table));
    return key !== null ? table[key] ?? null : null;
  },

  /** The annotation locale keys from the manifest (the family manifest
   * excluded). */
  annotationLocales(): string[] {
    return Data.index("annotations", () =>
      artifactLocaleKeys(/^annotations\/(.+)\.json$/).filter((key) => key !== "manifest"));
  },

  /** The emoji annotation record for one emoji (rhoella/rhoella#239): the
   * {default: [keywords], tts: [name]} record for the emoji — the
   * locale's own annotation map first, then its parent subtag maps
   * (en-AU -> en); null when no candidate carries the key. */
  emojiAnnotation(emoji: string, locale = "en-US"): Record<string, unknown> | null {
    const code = String(emoji);
    const parts = String(locale).replace(/_/g, "-").split("-");
    const locales = Cldr.annotationLocales();
    while (parts.length > 0) {
      const candidate = parts.join("-");
      if (locales.includes(candidate)) {
        const artifact = loadArtifact(`annotations/${candidate}.json`) as {
          annotations?: Record<string, Record<string, unknown>>;
        };
        const table = artifact.annotations ?? {};
        if (Object.prototype.hasOwnProperty.call(table, code)) return table[code] ?? null;
      }
      parts.pop();
    }
    return null;
  },

  /** The emoji annotation map for a locale (rhoella/rhoella#239): the
   * locale's own annotations/<locale>.json map through the subtag ladder
   * — the 78 baked CLDR annotation locales (some partial override maps).
   * Null for a locale the package lacks. */
  emojiAnnotations(locale = "en-US"): Record<string, Record<string, unknown>> | null {
    const key = resolve(locale, Cldr.annotationLocales());
    if (key === null) return null;
    const artifact = loadArtifact(`annotations/${key}.json`) as {
      annotations?: Record<string, Record<string, unknown>>;
    };
    return artifact.annotations ?? null;
  },

  /** The whole BCP 47 extension keyword registry (rhoella/rhoella#242):
   * the u and t extension tables (29 u keys, 8 t keys, 1,080 values). */
  bcp47Keywords(): Record<string, Record<string, Record<string, unknown>>> {
    const artifact = loadArtifact("bcp47-keywords.json") as {
      keywords?: Record<string, Record<string, Record<string, unknown>>>;
    };
    return artifact.keywords ?? {};
  },

  /** The BCP 47 keyword record for a key (rhoella/rhoella#242): the
   * {description, alias?, value_type?, values} record; the key is looked
   * up across the u then t extension tables. Null for an unknown key. */
  bcp47Keyword(key: string): Record<string, unknown> | null {
    const keywords = Cldr.bcp47Keywords();
    for (const extension of ["u", "t"]) {
      const table = keywords[extension] ?? {};
      if (Object.prototype.hasOwnProperty.call(table, key)) return table[key] ?? null;
    }
    return null;
  },

  /** The subdivision alias record for a code (rhoella/rhoella#242):
   * {replacement, reason}; null for an unknown code. */
  subdivisionAlias(code: string): Record<string, unknown> | null {
    const artifact = loadArtifact("subdivision-zone-aliases.json") as {
      subdivision_aliases?: Record<string, Record<string, unknown>>;
    };
    const table = artifact.subdivision_aliases ?? {};
    return Object.prototype.hasOwnProperty.call(table, code) ? table[code] ?? null : null;
  },

  /** The time zone alias record for a zone id (rhoella/rhoella#242):
   * {replacement, reason}; null for an unknown zone. */
  zoneAlias(zoneId: string): Record<string, unknown> | null {
    const artifact = loadArtifact("subdivision-zone-aliases.json") as {
      zone_aliases?: Record<string, Record<string, unknown>>;
    };
    const table = artifact.zone_aliases ?? {};
    return Object.prototype.hasOwnProperty.call(table, zoneId) ? table[zoneId] ?? null : null;
  },

  /** The person-name locale keys from the manifest (the family manifest
   * excluded). */
  personNameLocales(): string[] {
    return Data.index("person-names", () =>
      artifactLocaleKeys(/^person-names\/(.+)\.json$/).filter((key) => key !== "manifest"));
  },

  /** The person-names record for a locale (rhoella/rhoella#245): the
   * personNames record through the subtag ladder. Null for a locale the
   * package lacks. */
  personNames(locale = "en-US"): Record<string, unknown> | null {
    const key = resolve(locale, Cldr.personNameLocales());
    if (key === null) return null;
    const artifact = loadArtifact(`person-names/${key}.json`) as {
      person_names?: Record<string, unknown>;
    };
    return artifact.person_names ?? null;
  },

  /** The locale's default name order (rhoella/rhoella#245): "surnameFirst"
   * or "givenFirst". Null for a locale the package lacks. */
  personNameOrder(locale = "en-US"): string | null {
    const key = resolve(locale, Cldr.personNameLocales());
    if (key === null) return null;
    const record = Cldr.personNames(key);
    if (record === null) return null;
    const language = key.split("-")[0];
    const surnameFirst = (record.surnameFirst as string[] | undefined) ?? [];
    return surnameFirst.includes(language) ? "surnameFirst" : "givenFirst";
  },

  /** One person-name pattern from the personName graph
   * (rhoella/rhoella#245); the options default to the locale's own
   * order / length / formality and the "referring" usage. */
  personNamePattern(
    locale = "en-US",
    options: { order?: string; length?: string; usage?: string; formality?: string } = {},
  ): string | null {
    const key = resolve(locale, Cldr.personNameLocales());
    if (key === null) return null;
    const record = Cldr.personNames(key);
    if (record === null) return null;
    const order = options.order ?? Cldr.personNameOrder(key);
    const length = options.length ?? (record.length as string | undefined);
    const usage = options.usage ?? "referring";
    const formality = options.formality ?? (record.formality as string | undefined);
    let node: unknown = record.personName;
    for (const part of [order, length, usage, formality]) {
      if (typeof node !== "object" || node === null || part === null || part === undefined) {
        return null;
      }
      node = (node as Record<string, unknown>)[part];
    }
    return typeof node === "string" ? node : null;
  },

  /** The Unicode locale extension (-u-) keywords of a locale id
   * (rhoella/rhoella#248): the keyword map (a valueless key maps to
   * true; multi-subtag values join with "-"). Null when the locale
   * carries no -u- extension. */
  localeKeywords(locale = "en-US"): Record<string, string | boolean> | null {
    const parts = String(locale).replace(/_/g, "-").split("-");
    let start = -1;
    for (let i = 1; i < parts.length; i += 1) {
      if (parts[i].length === 1) {
        start = i;
        break;
      }
    }
    if (start < 0 || parts[start].toLowerCase() !== "u") return null;
    const keywords: Record<string, string | boolean> = {};
    let key: string | null = null;
    let value: string | null = null;
    const flush = () => {
      if (key !== null) {
        keywords[key] = value === null ? true : value;
        key = null;
        value = null;
      }
    };
    for (let i = start + 1; i < parts.length; i += 1) {
      const part = parts[i];
      if (part.length === 1) break;
      if (part.length === 2) {
        flush();
        key = part;
        value = null;
      } else if (key !== null) {
        value = value === null ? part : `${value}-${part}`;
      }
    }
    flush();
    return keywords;
  },

  /** The segmentation metadata for a locale (rhoella/rhoella#249). */
  segmentations(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("segmentations.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The SentenceBreak suppression list for a locale (rhoella/rhoella#249). */
  sentenceSuppressions(locale = "en-US"): string[] | null {
    const record = Cldr.segmentations(locale);
    const sentence = (record?.SentenceBreak ?? null) as { standard?: string[] } | null;
    return sentence?.standard ?? null;
  },

  /** The sealed CLDR segmentation rule chains (rhoella/rhoella#442):
   * the grapheme / word / sentence / line rulesets and the locale
   * override sections (segmentation-rules.json — CLDR 49.1
   * common/segments). */
  segmentationRules(): Record<string, unknown> {
    return loadArtifact("segmentation-rules.json") as Record<string, unknown>;
  },

  /** The sealed Unicode property tables the segmentation rules match on
   * (unicode-properties.json — UCD 18.0.0). */
  unicodeProperties(): Record<string, unknown> {
    return loadArtifact("unicode-properties.json") as Record<string, unknown>;
  },

  /** The sealed CLDR transform rules and metadata (rhoella/rhoella#445):
   * the 380 transforms with their verbatim tRule text and the alias
   * index (transforms.json — CLDR 49.1 common/transforms). */
  transforms(): Record<string, unknown> {
    return loadArtifact("transforms.json") as Record<string, unknown>;
  },

  /** The sealed unit-conversion tables (rhoella/rhoella#445): the
   * prefixes, the unit constants, the quantities and base units, the
   * convertUnit factors/offsets and the unit aliases
   * (unit-conversion.json — CLDR 49.1 common/supplemental/units.xml). */
  unitConversion(): Record<string, unknown> {
    return loadArtifact("unit-conversion.json") as Record<string, unknown>;
  },

  /** The sealed Unicode 18.0.0 normalization data (rhoella/rhoella#470,
   * rhoella-cldr 0.2.57): the 3,901 one-step compatibility
   * decompositions and the 1,120 Full_Composition_Exclusion code points
   * the NFC/NFKC/NFKD forms read (normalization.json — UCD 18.0.0). */
  normalization(): Record<string, unknown> {
    return loadArtifact("normalization.json") as Record<string, unknown>;
  },

  /** The sealed Unicode 18.0.0 case mapping data (rhoella/rhoella#495,
   * #496; rhoella-cldr 0.2.58): the baked casing.json artifact — the
   * simple upper/lower/title maps from UnicodeData.txt, the
   * unconditional and conditional (language-tagged) SpecialCasing.txt
   * entries, and the full (C+F) and Turkic (T) CaseFolding.txt maps. */
  casing(): Record<string, unknown> {
    return loadArtifact("casing.json") as Record<string, unknown>;
  },

  // --- the CLDR supplementary register (rhoella/rhoella#495, #498;
  // rhoella-cldr 0.2.58) ----------------------------------------------
  //
  // Plain code lookups over the sealed supplemental artifacts: the
  // canonical CLDR code (a script code like "Latn", a territory like
  // "DE", a calendar id like "gregorian", a language group like "gem")
  // or null — no ladder, no fallback. The records are the Data-layer
  // frozen artifact objects.

  /** The CLDR script metadata record for a script code (`Latn`): rank,
   * age, sample_char, id_usage, rtl, lb_letters, has_case, shaping_req,
   * ime, density, origin_country, likely_language. Null for an unknown
   * code. */
  scriptMetadata(script: string): Record<string, unknown> | null {
    const artifact = loadArtifact("script-metadata.json") as {
      scripts?: Record<string, Record<string, unknown>>;
    };
    const scripts = artifact.scripts ?? {};
    const code = script == null ? "" : String(script);
    return Object.prototype.hasOwnProperty.call(scripts, code) ? scripts[code] ?? null : null;
  },

  /** The CLDR territory info record for a territory code (`DE`):
   * population, gdp, literacy_percent and the per-language records
   * (population_percent, official_status, writing_percent,
   * literacy_percent). Null for an unknown code. */
  territoryInfo(territory: string): Record<string, unknown> | null {
    const artifact = loadArtifact("territory-info.json") as {
      territories?: Record<string, Record<string, unknown>>;
    };
    const territories = artifact.territories ?? {};
    const code = territory == null ? "" : String(territory);
    return Object.prototype.hasOwnProperty.call(territories, code)
      ? territories[code] ?? null
      : null;
  },

  /** The primary IANA time zone of a territory (`DE` →
   * "Europe/Berlin") — only the territories CLDR names carry one; null
   * otherwise. */
  primaryZone(territory: string): string | null {
    const artifact = loadArtifact("primary-zones.json") as {
      zones?: Record<string, string>;
    };
    const zones = artifact.zones ?? {};
    const code = territory == null ? "" : String(territory);
    return Object.prototype.hasOwnProperty.call(zones, code) ? zones[code] ?? null : null;
  },

  /** The CLDR calendar data record for a calendar id (`gregorian`):
   * calendar_system, inherit_eras and the eras array (code, start,
   * end, aliases). Null for an unknown code. */
  calendarData(calendar: string): Record<string, unknown> | null {
    const artifact = loadArtifact("calendar-data.json") as {
      calendars?: Record<string, Record<string, unknown>>;
    };
    const calendars = artifact.calendars ?? {};
    const code = calendar == null ? "" : String(calendar);
    return Object.prototype.hasOwnProperty.call(calendars, code)
      ? calendars[code] ?? null
      : null;
  },

  /** The CLDR code mappings record for a territory or currency code
   * (`AD` → { alpha3, numeric, fips10 }, `ALL` → { numeric }). Null
   * for an unknown code. */
  codeMappings(code: string): Record<string, unknown> | null {
    const artifact = loadArtifact("code-mappings.json") as {
      mappings?: Record<string, Record<string, unknown>>;
    };
    const mappings = artifact.mappings ?? {};
    const key = code == null ? "" : String(code);
    return Object.prototype.hasOwnProperty.call(mappings, key) ? mappings[key] ?? null : null;
  },

  /** The member codes of a CLDR language group (`gem` → the sorted
   * member languages and nested subgroup ids), or null. */
  languageGroup(group: string): string[] | null {
    const artifact = loadArtifact("language-groups.json") as {
      groups?: Record<string, string[]>;
    };
    const groups = artifact.groups ?? {};
    const key = group == null ? "" : String(group);
    return Object.prototype.hasOwnProperty.call(groups, key) ? groups[key] ?? null : null;
  },

  /** The CLDR language groups a language code belongs to (`en` →
   * ["gmw"]), or null for a code no group lists. */
  languageGroups(language: string): string[] | null {
    const artifact = loadArtifact("language-groups.json") as {
      by_language?: Record<string, string[]>;
    };
    const byLanguage = artifact.by_language ?? {};
    const key = language == null ? "" : String(language);
    return Object.prototype.hasOwnProperty.call(byLanguage, key)
      ? byLanguage[key] ?? null
      : null;
  },

  /** The unit's grammatical gender (rhoella/rhoella#250). */
  unitGender(unit: string, locale = "en-US", form: "long" | "short" | "narrow" = "long"): string | null {
    const entry = Cldr.unitEntry(unit, locale, form);
    if (!entry) return null;
    const gender = (entry as { gender?: string }).gender;
    return gender ?? null;
  },

  /** The case-qualified unit pattern (rhoella/rhoella#250). */
  unitGrammaticalPattern(
    unit: string,
    count: string | number,
    grammaticalCase: string,
    locale = "en-US",
    form: "long" | "short" | "narrow" = "long",
  ): string | null {
    const entry = Cldr.unitEntry(unit, locale, form);
    if (!entry) return null;
    const grammatical = (entry as { grammatical?: Record<string, Record<string, string>> }).grammatical ?? {};
    const table = grammatical[grammaticalCase];
    if (!table) return null;
    const category = Cldr.countCategory(count, locale);
    return table[category] ?? table.other ?? null;
  },

  /** The derived-annotation locale keys from the manifest (the family
   * manifest excluded). */
  annotationDerivedLocales(): string[] {
    return Data.index("annotations-derived", () =>
      artifactLocaleKeys(/^annotations-derived\/(.+)\.json$/).filter((key) => key !== "manifest"));
  },

  /** The derived emoji annotation record for one emoji
   * (rhoella/rhoella#251) with the per-key ladder fallback. */
  emojiDerivedAnnotation(emoji: string, locale = "en-US"): Record<string, unknown> | null {
    const code = String(emoji);
    const parts = String(locale).replace(/_/g, "-").split("-");
    const locales = Cldr.annotationDerivedLocales();
    while (parts.length > 0) {
      const candidate = parts.join("-");
      if (locales.includes(candidate)) {
        const artifact = loadArtifact(`annotations-derived/${candidate}.json`) as {
          annotations?: Record<string, Record<string, unknown>>;
        };
        const table = artifact.annotations ?? {};
        if (Object.prototype.hasOwnProperty.call(table, code)) return table[code] ?? null;
      }
      parts.pop();
    }
    return null;
  },

  /** The derived emoji annotation map for a locale (rhoella/rhoella#251). */
  emojiDerivedAnnotations(locale = "en-US"): Record<string, Record<string, unknown>> | null {
    const key = resolve(locale, Cldr.annotationDerivedLocales());
    if (key === null) return null;
    const artifact = loadArtifact(`annotations-derived/${key}.json`) as {
      annotations?: Record<string, Record<string, unknown>>;
    };
    return artifact.annotations ?? null;
  },

  /** The currency fraction metadata for a code (rhoella/rhoella#193): the
   * resolved record — digits, rounding, cash_digits, cash_rounding — from
   * the global currency-fractions.json table; a code the table does not
   * list falls to the default record (the TR35 default rule). */
  currencyFraction(code: string): Record<string, number> {
    const artifact = loadArtifact("currency-fractions.json") as {
      default: Record<string, number>;
      fractions: Record<string, Record<string, number>>;
    };
    return artifact.fractions[code] ?? artifact.default;
  },

  /** The calendar preference list for a locale (rhoella/rhoella#196): the
   * territory's ordered list of commonly used CLDR calendars. Null for a
   * locale the package lacks. */
  calendarPreference(locale = "en-US"): string[] | null {
    const artifact = loadArtifact("calendar-preferences.json") as {
      locales?: Record<string, string[]>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The hour-cycle preference record for a locale (rhoella/rhoella#196):
   * {preferred, allowed} — the hour cycle the 'j' skeleton symbol selects
   * and the allowed tokens in preference order. Null for a locale the
   * package lacks. */
  timeData(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("time-data.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The day-period rule tables for a locale (rhoella/rhoella#199): the
   * {format, selection} record. Null for a locale the package lacks. */
  dayPeriodRules(locale = "en-US"): Record<string, unknown> | null {
    const artifact = loadArtifact("day-period-rules.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The day period for a time of day (rhoella/rhoella#199): a "HH:MM"
   * 24-hour time mapped through the locale's rule table — the fixed `at`
   * points first (noon, midnight), then the covering `from`/`before`
   * interval (midnight-spanning allowed); a locale with no rule table
   * takes the TR35 fallback: am before 12:00, pm from 12:00. `type`
   * selects the format (default) or selection table. */
  dayPeriod(time: string, locale = "en-US", type = "format"): string {
    const kind = String(type);
    if (kind !== "format" && kind !== "selection") {
      throw new CldrError(
        `unknown day period rule type ${JSON.stringify(kind)} (format, selection)`,
      );
    }
    const minutes = dayPeriodMinutes(String(time));
    const rules = Cldr.dayPeriodRules(locale) as
      | Record<string, Record<string, Record<string, string>>>
      | null;
    const table = rules?.[kind];
    const fallback = () => (minutes < 720 ? "am" : "pm");
    if (!table) return fallback();
    for (const [name, rule] of Object.entries(table)) {
      if (rule.at !== undefined && dayPeriodMinutes(rule.at) === minutes) return name;
    }
    for (const [name, rule] of Object.entries(table)) {
      if (rule.from === undefined || rule.before === undefined) continue;
      const from = dayPeriodMinutes(rule.from);
      const before = dayPeriodMinutes(rule.before, true);
      const hit =
        before > from
          ? minutes >= from && minutes < before
          : minutes >= from || minutes < before;
      if (hit) return name;
    }
    return fallback();
  },

  /** The territory unit preference record for a locale
   * (rhoella/rhoella#202): category -> usage -> ranked unit list, from
   * the global unit-preferences.json map through the locale ladder.
   * Null for a locale the package lacks. */
  unitPreferences(
    locale = "en-US",
  ): Record<string, Record<string, Record<string, unknown>[]>> | null {
    const artifact = loadArtifact("unit-preferences.json") as {
      locales?: Record<string, Record<string, Record<string, Record<string, unknown>[]>>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** The ranked unit list for a category and usage (rhoella/rhoella#202):
   * a usage name the record lacks truncates at its last dash toward
   * "default" (TR35). An unknown category throws CldrError; a locale the
   * package lacks returns null. */
  unitPreference(
    category: string,
    locale = "en-US",
    usage = "default",
  ): Record<string, unknown>[] | null {
    const name = String(category);
    if (!UNIT_PREFERENCE_CATEGORIES.includes(name)) {
      throw new CldrError(
        `unknown unit category ${JSON.stringify(name)} (${UNIT_PREFERENCE_CATEGORIES.join(", ")})`,
      );
    }
    const record = Cldr.unitPreferences(locale);
    if (!record) return null;
    const usages = record[name];
    if (!usages) return null;
    return unitPreferenceUsage(usages, String(usage));
  },

  /** The CLDR parent of a locale (rhoella/rhoella#206): the explicit
   * parentLocale override when one is registered (en-AU -> en-001,
   * zh-Hant-MO -> zh-Hant-HK, hi-Latn -> en-IN), else the nonlikelyScript
   * rule (a lang-script locale whose script is not the language's likely
   * script has und), else the default truncation (a single-subtag
   * locale's parent is und). Always a string. */
  parentLocale(locale = "en-US"): string {
    const artifact = loadArtifact("parent-locales.json") as {
      parent_locales?: Record<string, string>;
      nonlikely_script: string;
      likely_scripts?: Record<string, string>;
    };
    const id = String(locale).replace(/_/g, "-");
    const parents = artifact.parent_locales ?? {};
    if (Object.prototype.hasOwnProperty.call(parents, id)) return parents[id];
    const root = artifact.nonlikely_script;
    const parts = id.split("-");
    if (parts.length === 2 && /^[A-Za-z]{4}$/.test(parts[1])) {
      const likely = (artifact.likely_scripts ?? {})[parts[0]];
      if (likely !== undefined && likely.toLowerCase() !== parts[1].toLowerCase()) {
        return root;
      }
    }
    if (parts.length <= 1) return root;
    return parts.slice(0, -1).join("-");
  },

  /** The collation-component parent override of a locale
   * (rhoella/rhoella#206), or null. */
  collationParent(locale = "en-US"): string | null {
    const artifact = loadArtifact("parent-locales.json") as {
      collations?: Record<string, string>;
    };
    const id = String(locale).replace(/_/g, "-");
    const table = artifact.collations ?? {};
    return Object.prototype.hasOwnProperty.call(table, id) ? table[id] : null;
  },

  /** The CLDR likely subtags for a locale (rhoella/rhoella#209): TR35's
   * Add Likely Subtags — the most likely full lang-Script-Region form
   * (zh-TW -> zh-Hant-TW, und-Arab-AF -> fa-Arab-AF, en-ZZ ->
   * en-Latn-US). Null when no lookup entry matches. */
  maximizeLocale(locale = "en-US"): string | null {
    const artifact = loadArtifact("likely-subtags.json") as {
      likely_subtags?: Record<string, string>;
    };
    return maximizeLocaleIn(artifact.likely_subtags ?? {}, String(locale));
  },

  /** The CLDR likely subtags minimized (rhoella/rhoella#209): TR35's
   * Remove Likely Subtags — the shortest trial (language, then
   * language-region, then language-script; favor "script" flips the last
   * two) that maximizes back to the locale's maximum. An unknown favor
   * throws CldrError; null when the locale has no likely entry. */
  minimizeLocale(locale = "en-US", favor = "region"): string | null {
    const name = String(favor);
    if (name !== "region" && name !== "script") {
      throw new CldrError(`unknown minimize favor ${JSON.stringify(name)} (region, script)`);
    }
    const artifact = loadArtifact("likely-subtags.json") as {
      likely_subtags?: Record<string, string>;
    };
    const table = artifact.likely_subtags ?? {};
    const maximum = maximizeLocaleIn(table, String(locale));
    if (maximum === null) return null;
    const [language, script, region] = maximum.split("-");
    const trials =
      name === "script"
        ? [language, `${language}-${script}`, `${language}-${region}`]
        : [language, `${language}-${region}`, `${language}-${script}`];
    for (const trial of trials) {
      if (maximizeLocaleIn(table, trial) === maximum) return trial;
    }
    return maximum;
  },

  /** The symbol tables for a calendar in a locale (rhoella/rhoella#169):
   * months, days, dayPeriods, quarters, eras — gregorian by default,
   * plus the sixteen non-gregorian CLDR calendars. Null for a locale the
   * package lacks; an unknown calendar name throws CldrError. */
  calendarSymbols(locale: string, calendar = "gregorian"): Record<string, unknown> | null {
    const name = String(calendar);
    if (!CALENDARS.includes(name)) {
      throw new CldrError(
        `unknown calendar ${JSON.stringify(name)} (${CALENDARS.join(", ")})`,
      );
    }
    const key = resolve(locale, Cldr.calendarLocales());
    if (!key) return null;
    return (loadArtifact(`calendars/${key}.json`) as
      Record<string, Record<string, unknown>>)[name] ?? null;
  },

  /** The localized name for a time zone (rhoella/rhoella#184): the
   * zone's own table name when the locale carries one (CLDR 49:
   * Etc/UTC), else the name of the zone's current metazone. Null for a
   * zone or locale the package lacks; an unknown width or kind throws
   * CldrError. */
  timeZoneName(
    zone: string,
    locale = "en-US",
    width = "long",
    kind = "generic",
  ): string | null {
    const [w, k] = timeZoneWidthKind(width, kind);
    const key = resolve(locale, Cldr.timeZoneLocales());
    if (!key) return null;
    const record = loadArtifact(`time-zones/${key}.json`) as {
      zones?: Record<string, Record<string, Record<string, string>>>;
      metazones?: Record<string, Record<string, Record<string, string>>>;
    };
    const own = record.zones?.[zone]?.[w]?.[k];
    if (own) return own;
    const metazone = Cldr.timeZoneMetazone(zone);
    if (metazone === null) return null;
    return record.metazones?.[metazone]?.[w]?.[k] ?? null;
  },

  /** The locale's exemplar city for a time zone (rhoella/rhoella#184). */
  timeZoneExemplarCity(zone: string, locale = "en-US"): string | null {
    const key = resolve(locale, Cldr.timeZoneLocales());
    if (!key) return null;
    const artifact = loadArtifact(`time-zones/${key}.json`) as {
      zones?: Record<string, Record<string, string>>;
    };
    return artifact.zones?.[zone]?.["exemplar_city"] ?? null;
  },

  /** The localized name of a CLDR metazone (rhoella/rhoella#184). */
  metazoneName(
    metazone: string,
    locale = "en-US",
    width = "long",
    kind = "generic",
  ): string | null {
    const [w, k] = timeZoneWidthKind(width, kind);
    const key = resolve(locale, Cldr.timeZoneLocales());
    if (!key) return null;
    const artifact = loadArtifact(`time-zones/${key}.json`) as {
      metazones?: Record<string, Record<string, Record<string, string>>>;
    };
    return artifact.metazones?.[metazone]?.[w]?.[k] ?? null;
  },

  /** The locale's time zone format templates (rhoella/rhoella#184). */
  timeZoneFormats(locale = "en-US"): Record<string, string> | null {
    const key = resolve(locale, Cldr.timeZoneLocales());
    if (!key) return null;
    const artifact = loadArtifact(`time-zones/${key}.json`) as {
      formats?: Record<string, string>;
    };
    return artifact.formats ?? null;
  },

  /** The current metazone of a time zone (rhoella/rhoella#184): the
   * derived zone → metazone map. Null for a zone the package does not
   * map. */
  timeZoneMetazone(zone: string): string | null {
    const artifact = loadArtifact("time-zone-metazones.json") as {
      metazones?: Record<string, string>;
    };
    return artifact.metazones?.[zone] ?? null;
  },

  timeZoneLocales(): string[] {
    return Data.index("time-zones", () =>
      artifactLocaleKeys(/^time-zones\/(.+)\.json$/).filter((key) => key !== "manifest"));
  },

  /** The per-locale CLDR delimiters (rhoella-cldr >= 0.2.7, rhoella#93):
   * quotation_start/end and alternate_quotation_start/end — the
   * punctuation profiles' quotes basis. Null for locales the package
   * lacks (the fallback law, like plurals and number symbols). */
  delimiters(locale: string): Record<string, unknown> | null {
    const key = resolve(locale, Cldr.delimiterLocales());
    if (!key) return null;
    return (loadArtifact(`delimiters/${key}.json`) as
      Record<string, Record<string, unknown>>).delimiters;
  },

  /** The unit vocabulary (the units-domain model): the localized
   * display names, per-count patterns and compound patterns a renderer
   * needs to localize a measurement — the number itself renders on the
   * host (rhoella#36): a pattern's {0} is the host's to fill. The
   * fallback law holds for LOCALES (null through the subtag ladder);
   * an unknown form, compound or category, and a unit the package does
   * not carry, are loud CldrErrors — no English fallback. */
  unitName(
    unit: string,
    locale: string,
    form: "long" | "short" | "narrow" = "long",
  ): string | null {
    const entry = Cldr.unitEntry(unit, locale, form);
    if (!entry) return null;
    return (entry as { displayName?: string }).displayName ?? null;
  },

  /** The unit's pattern for a count: the count is a NUMBER (a numeric
   * string — the category derives through the package's rules) or a
   * category name a host that already knows it passes directly. */
  unitPattern(
    unit: string,
    count: string | number,
    locale: string,
    form: "long" | "short" | "narrow" = "long",
  ): string | null {
    const entry = Cldr.unitEntry(unit, locale, form);
    if (!entry) return null;
    const category = Cldr.countCategory(count, locale);
    const patterns = (entry as { patterns?: Record<string, string> }).patterns ?? {};
    const pattern = patterns[category] ?? patterns.other;
    if (pattern === undefined) {
      throw new CldrError(
        `no ${JSON.stringify(category)} pattern for unit ${JSON.stringify(unit)} (locale ${JSON.stringify(Cldr.unitLocale(locale))})`,
      );
    }
    return pattern;
  },

  /** A compound pattern: per ("{0} per {1}"), times ("{0}-{1}"),
   * power2 ("square {0}") and power3 ("cubic {0}"); the powers carry
   * per-category forms — pass a count to select one. */
  unitCompoundPattern(
    compound: string,
    count: string | number | null,
    locale: string,
    form: "long" | "short" | "narrow" = "long",
  ): string | null {
    if (!UNIT_COMPOUNDS.includes(compound)) {
      throw new CldrError(
        `unknown unit compound ${JSON.stringify(compound)} (per, times, power2, power3)`,
      );
    }
    const formName = Cldr.unitForm(form);
    if (count !== null && !COUNTED_COMPOUNDS.includes(compound)) {
      throw new CldrError(`unit compound ${JSON.stringify(compound)} takes no count`);
    }
    const key = resolve(locale, Cldr.unitLocales());
    if (!key) return null;
    const table = (loadArtifact(`units/${key}.json`) as {
      compound?: Record<string, Record<string, string | Record<string, string>>>;
    }).compound?.[formName];
    if (!table) {
      throw new CldrError(
        `no unit compound ${JSON.stringify(compound)} in the package (form ${JSON.stringify(formName)}, locale ${JSON.stringify(key)})`,
      );
    }
    if (count === null) return (table[compound] as string | undefined) ?? null;
    const category = Cldr.countCategory(count, locale);
    const counts = table[`${compound}_counts`] as Record<string, string> | undefined;
    return counts?.[category] ?? counts?.other ?? (table[compound] as string | undefined) ?? null;
  },

  /** The mixed-unit composition (rhoella/rhoella#168, TR35 Unit
   * Sequences): join already-localized unit quantities with the
   * locale's unit listPattern at the width the form names — long uses
   * the `unit` type, short `unit-short`, narrow `unit-narrow`. The
   * ", " join is the fallback on a locale miss (the list law). */
  unitSequence(
    items: string[],
    locale: string,
    form: "long" | "short" | "narrow" = "long",
  ): string {
    const formName = Cldr.unitForm(form);
    return Cldr.list(items.map(String), {
      locale,
      conj: "unit",
      style: formName === "long" ? "standard" : formName,
    });
  },

  /** The durationUnit pattern (rhoella#168): the CLDR durationUnitPattern
   * for a skeleton type — hm, hms or ms. Null for a locale the package
   * lacks; an unknown kind is loud. */
  durationPattern(kind: string, locale: string): string | null {
    if (!DURATION_TYPES.includes(kind)) {
      throw new CldrError(`unknown duration type ${JSON.stringify(kind)} (hm, hms, ms)`);
    }
    const key = resolve(locale, Cldr.unitLocales());
    if (!key) return null;
    const artifact = loadArtifact(`units/${key}.json`) as {
      duration_patterns?: Record<string, string>;
    };
    return artifact.duration_patterns?.[kind] ?? null;
  },

  /** The coordinateUnit display name ("cardinal direction" /
   * "direction") per form (rhoella#168). */
  coordinateUnitName(locale: string, form: "long" | "short" | "narrow" = "long"): string | null {
    const table = Cldr.coordinateUnitTable(locale, form);
    return table === null ? null : ((table["displayName"] as string | undefined) ?? null);
  },

  /** The coordinateUnit direction template ("{0} east" / "東経{0}") for
   * east/north/south/west per form (rhoella#168). */
  coordinateUnitPattern(
    direction: string,
    locale: string,
    form: "long" | "short" | "narrow" = "long",
  ): string | null {
    if (!COORDINATE_DIRECTIONS.includes(direction)) {
      throw new CldrError(
        `unknown coordinate direction ${JSON.stringify(direction)} (east, north, south, west)`,
      );
    }
    const table = Cldr.coordinateUnitTable(locale, form);
    return table === null ? null : ((table[direction] as string | undefined) ?? null);
  },

  coordinateUnitTable(
    locale: string,
    form: "long" | "short" | "narrow" | string = "long",
  ): Record<string, unknown> | null {
    const formName = Cldr.unitForm(form);
    const key = resolve(locale, Cldr.unitLocales());
    if (!key) return null;
    const artifact = loadArtifact(`units/${key}.json`) as {
      coordinate_unit?: Record<string, Record<string, unknown>>;
    };
    return artifact.coordinate_unit?.[formName] ?? null;
  },

  unitForm(form: "long" | "short" | "narrow" | string): "long" | "short" | "narrow" {
    const name = String(form);
    if (UNIT_FORMS.includes(name)) {
      return name as "long" | "short" | "narrow";
    }
    throw new CldrError(`unknown unit form ${JSON.stringify(name)} (long, short, narrow)`);
  },

  unitLocale(locale: string): string | null {
    return resolve(locale, Cldr.unitLocales());
  },

  unitEntry(
    unit: string,
    locale: string,
    form: "long" | "short" | "narrow" | string,
  ): Record<string, unknown> | null {
    const formName = Cldr.unitForm(form);
    const key = resolve(locale, Cldr.unitLocales());
    if (!key) return null;
    const artifact = loadArtifact(`units/${key}.json`) as {
      forms?: Record<string, Record<string, Record<string, unknown>>>;
    };
    const entry = artifact.forms?.[formName]?.[unit];
    if (!entry) {
      throw new CldrError(
        `no unit ${JSON.stringify(unit)} in the package (form ${JSON.stringify(formName)}, locale ${JSON.stringify(key)})`,
      );
    }
    return entry;
  },

  /** The baked unit ids of a locale's form table, sorted (the Fluent
   * NUMBER unit lookup basis — Intl-style `unit:` names resolve to the
   * `<category>-<core>` ids; rhoella/rhoella#441). Empty for a locale
   * the package lacks. */
  unitIds(locale = "en-US", form: "long" | "short" | "narrow" | string = "long"): string[] {
    const formName = Cldr.unitForm(form);
    const key = resolve(locale, Cldr.unitLocales());
    if (!key) return [];
    const artifact = loadArtifact(`units/${key}.json`) as {
      forms?: Record<string, Record<string, unknown>>;
    };
    return Object.keys(artifact.forms?.[formName] ?? {}).sort();
  },

  /** A count is a NUMBER (numeric — the category derives through the
   * package's rules) or a CATEGORY name a host that already knows it
   * passes directly. */
  countCategory(count: string | number, locale: string): string {
    const name = String(count);
    if (/^-?(?:\d+(?:\.\d+)?|\d+\.\d*)$/.test(name.trim()) && name.trim() !== "") {
      return PluralRules.category(name.trim(), locale);
    }
    if (!PLURAL_CATEGORIES.includes(name.trim())) {
      throw new CldrError(`unknown plural category ${JSON.stringify(count)}`);
    }
    return name.trim();
  },

  /** The currency vocabulary (cldr-numbers-full): display names, the
   * standard and narrow symbols, and the per-plural-category amount
   * patterns composed as "{0} <name>" — the units family's contract
   * (the {0} stays the host's to fill). CLDR's symbol fallback laws
   * apply: a missing narrow symbol takes the standard one, and a
   * currency CLDR ships no symbol for resolves to its ISO code. */
  currencyName(code: string, locale: string): string | null {
    const entry = Cldr.currencyEntry(code, locale);
    if (!entry) return null;
    return (entry as { name?: string }).name ?? null;
  },

  currencySymbol(
    code: string,
    locale: string,
    form: "standard" | "narrow" | string = "standard",
  ): string | null {
    const formName = Cldr.currencyForm(form);
    const entry = Cldr.currencyEntry(code, locale);
    if (!entry) return null;
    const record = entry as { symbol?: string; narrow?: string };
    const symbol = formName === "narrow" ? (record.narrow ?? record.symbol) : record.symbol;
    return symbol ?? code;
  },

  currencyPattern(code: string, count: string | number, locale: string): string | null {
    const entry = Cldr.currencyEntry(code, locale);
    if (!entry) return null;
    const category = Cldr.countCategory(count, locale);
    const patterns = (entry as { patterns?: Record<string, string> }).patterns ?? {};
    const pattern = patterns[category] ?? patterns.other;
    if (pattern === undefined) {
      throw new CldrError(
        `no ${JSON.stringify(category)} pattern for currency ${JSON.stringify(code)} (locale ${JSON.stringify(Cldr.currencyLocale(locale))})`,
      );
    }
    return pattern;
  },

  currencyForm(form: "standard" | "narrow" | string): "standard" | "narrow" {
    const name = String(form);
    if (CURRENCY_FORMS.includes(name)) {
      return name as "standard" | "narrow";
    }
    throw new CldrError(`unknown currency form ${JSON.stringify(name)} (standard, narrow)`);
  },

  currencyLocale(locale: string): string | null {
    return resolve(locale, Cldr.currencyLocales());
  },

  currencyLocales(): string[] {
    return Data.index("currencies", () => artifactLocaleKeys(/^currencies\/(.+)\.json$/));
  },

  currencyEntry(code: string, locale: string): Record<string, unknown> | null {
    const key = resolve(locale, Cldr.currencyLocales());
    if (!key) return null;
    const artifact = loadArtifact(`currencies/${key}.json`) as {
      currencies?: Record<string, Record<string, unknown>>;
    };
    const entry = artifact.currencies?.[code];
    if (!entry) {
      throw new CldrError(
        `no currency ${JSON.stringify(code)} in the package (locale ${JSON.stringify(key)})`,
      );
    }
    return entry;
  },

  /** The date/time format patterns (cldr-dates-full's gregorian): the
   * twelve standard patterns (date/time/datetime × full/long/medium/
   * short) and the availableFormats skeleton map. Rhoella owns the
   * PATTERNS — a datetime pattern composes date and time through
   * {1}/{0}, which stay the host's to fill. null through the subtag
   * ladder for a locale the package lacks; CldrError for an unknown
   * kind or width. */
  datePattern(
    locale: string,
    kind: "date" | "time" | "datetime" | string = "date",
    format: "full" | "long" | "medium" | "short" | string = "long",
  ): string | null {
    const kindName = String(kind);
    if (!DATE_KINDS.includes(kindName)) {
      throw new CldrError(
        `unknown date kind ${JSON.stringify(kindName)} (date, time, datetime)`,
      );
    }
    const width = String(format);
    if (!DATE_WIDTHS.includes(width)) {
      throw new CldrError(
        `unknown date format ${JSON.stringify(width)} (full, long, medium, short)`,
      );
    }
    const key = resolve(locale, Cldr.dateFormatLocales());
    if (!key) return null;
    const artifact = loadArtifact(`date-formats/${key}.json`) as {
      formats?: Record<string, Record<string, string>>;
    };
    return artifact.formats?.[kindName]?.[width] ?? null;
  },

  /** The pattern for a CLDR skeleton ("yMd" → "M/d/y") — ICU's
   * skeleton API surface. null for a skeleton or locale the package
   * lacks (a lookup miss, not an error). */
  dateSkeleton(locale: string, skeleton: string): string | null {
    const key = resolve(locale, Cldr.dateFormatLocales());
    if (!key) return null;
    const artifact = loadArtifact(`date-formats/${key}.json`) as {
      skeletons?: Record<string, string>;
    };
    return artifact.skeletons?.[skeleton] ?? null;
  },

  /** The date interval formats (cldr-dates-full's intervalFormats,
   * rhoella/rhoella#166): the skeleton-keyed greatest-difference maps.
   * Rhoella owns the PATTERNS — the {0}/{1} placeholders stay the
   * host's to fill. null through the subtag ladder for a locale the
   * package lacks and for a skeleton the artifact lacks (a lookup
   * miss, not an error). */
  dateIntervalPatterns(locale: string, skeleton: string): Record<string, string> | null {
    const key = resolve(locale, Cldr.dateIntervalsLocales());
    if (!key) return null;
    const artifact = loadArtifact(`date-intervals/${key}.json`) as {
      skeletons?: Record<string, Record<string, string>>;
    };
    return artifact.skeletons?.[skeleton] ?? null;
  },

  /** The interval pattern for two datetimes whose greatest difference
   * is greatestDifference ("y"/"M"/"d"/"H"/"m"/"a"/…): the skeleton's
   * pattern for that component, or the locale's intervalFormatFallback
   * when the skeleton lacks the component (ICU's composition law).
   * null for a locale or skeleton the package lacks, and when no
   * fallback is prescribed. */
  dateIntervalPattern(
    locale: string,
    skeleton: string,
    greatestDifference: string,
  ): string | null {
    const key = resolve(locale, Cldr.dateIntervalsLocales());
    if (!key) return null;
    const artifact = loadArtifact(`date-intervals/${key}.json`) as {
      skeletons?: Record<string, Record<string, string>>;
      fallback?: string;
    };
    const patterns = artifact.skeletons?.[skeleton];
    if (!patterns) return null;
    return patterns[greatestDifference] ?? artifact.fallback ?? null;
  },

  /** The locale's intervalFormatFallback template ("{0} – {1}"). */
  intervalFormatFallback(locale: string): string | null {
    const key = resolve(locale, Cldr.dateIntervalsLocales());
    if (!key) return null;
    const artifact = loadArtifact(`date-intervals/${key}.json`) as {
      fallback?: string;
    };
    return artifact.fallback ?? null;
  },

  dateIntervalsLocales(): string[] {
    return Data.index("date-intervals", () => artifactLocaleKeys(/^date-intervals\/(.+)\.json$/));
  },

  dateFormatLocales(): string[] {
    return Data.index("date-formats", () => artifactLocaleKeys(/^date-formats\/(.+)\.json$/));
  },

  /** The relative-date vocabulary (cldr-dates-full's fields): field
   * display names, the exact relatives, and the future/past
   * relative-time patterns. Rhoella owns the PATTERNS — a relative-time
   * pattern's {0} stays the host's to fill. null through the subtag
   * ladder for a locale the package lacks; CldrError for an unknown
   * field, category or direction; an offset the locale lacks an exact
   * form for is a lookup miss. */
  dateFieldName(field: string, locale: string): string | null {
    const entry = Cldr.dateFieldEntry(field, locale);
    if (!entry) return null;
    const name = (entry as { displayName?: string }).displayName;
    if (name === undefined) {
      throw new CldrError(
        `no display name for field ${JSON.stringify(field)} (locale ${JSON.stringify(Cldr.dateFieldLocale(locale))})`,
      );
    }
    return name;
  },

  relativeDate(field: string, offset: number, locale: string): string | null {
    const entry = Cldr.dateFieldEntry(field, locale);
    if (!entry) return null;
    const relatives = (entry as { relative?: Record<string, string> }).relative ?? {};
    return relatives[String(offset)] ?? null;
  },

  relativeTimePattern(
    field: string,
    count: string | number,
    locale: string,
    direction: "future" | "past" | string = "future",
  ): string | null {
    const directionName = String(direction);
    if (!RELATIVE_DIRECTIONS.includes(directionName)) {
      throw new CldrError(
        `unknown relative direction ${JSON.stringify(directionName)} (future, past)`,
      );
    }
    const entry = Cldr.dateFieldEntry(field, locale);
    if (!entry) return null;
    const category = Cldr.countCategory(count, locale);
    const key = Cldr.dateFieldLocale(locale);
    const table = ((entry as {
      relativeTime?: Record<string, Record<string, string>>;
    }).relativeTime ?? {})[directionName];
    const pattern = table?.[category] ?? table?.other;
    if (pattern === undefined) {
      throw new CldrError(
        `no ${JSON.stringify(category)} ${directionName} pattern for field ${JSON.stringify(field)} (locale ${JSON.stringify(key)})`,
      );
    }
    return pattern;
  },

  dateFieldLocale(locale: string): string | null {
    return resolve(locale, Cldr.dateFieldLocales());
  },

  dateFieldLocales(): string[] {
    return Data.index("date-fields", () => artifactLocaleKeys(/^date-fields\/(.+)\.json$/));
  },

  dateFieldEntry(field: string, locale: string): Record<string, unknown> | null {
    if (!DATE_FIELDS.includes(field)) {
      throw new CldrError(
        `unknown date field ${JSON.stringify(field)} (${DATE_FIELDS.join(", ")})`,
      );
    }
    const key = resolve(locale, Cldr.dateFieldLocales());
    if (!key) return null;
    const artifact = loadArtifact(`date-fields/${key}.json`) as {
      fields?: Record<string, Record<string, unknown>>;
    };
    const entry = artifact.fields?.[field];
    if (!entry) {
      throw new CldrError(
        `no date field ${JSON.stringify(field)} in the package (locale ${JSON.stringify(key)})`,
      );
    }
    return entry;
  },

  unitLocales(): string[] {
    return Data.index("units", () =>
      artifactLocaleKeys(/^units\/(.+)\.json$/).filter((key) => key !== "manifest"));
  },

  /** The display name for a code (language, script or territory) in a
   * locale (rhoella#39), or null for a code/locale the package lacks —
   * the locale-function fallback law. */
  displayName(
    code: string,
    locale: string,
    kind:
      | "language" | "script" | "territory"
      | "languages" | "scripts" | "territories"
      | "key" | "keys" | "type" | "types" = "language",
  ): string | null {
    const table = {
      language: "languages", languages: "languages",
      script: "scripts", scripts: "scripts",
      territory: "territories", territories: "territories",
      // The setting vocabulary (rhoella/rhoella#171).
      key: "keys", keys: "keys", type: "types", types: "types",
    }[kind];
    if (!table) throw new CldrError(`unknown display-name kind ${JSON.stringify(kind)}`);
    const key = resolve(locale, Cldr.displayNameLocales());
    if (!key) return null;
    const artifact = loadArtifact(`display-names/${key}.json`) as {
      languages?: Record<string, string>;
      scripts?: Record<string, string>;
      territories?: Record<string, string>;
      keys?: Record<string, string>;
      types?: Record<string, Record<string, string>>;
    };
    if (table === "types") {
      // A setting VALUE is addressed by its compound "key@value" code
      // ("calendar@buddhist") — the types map is nested.
      const at = code.indexOf("@");
      if (at < 0) return null;
      return artifact.types?.[code.slice(0, at)]?.[code.slice(at + 1)] ?? null;
    }
    const entries = artifact[table as "languages" | "scripts" | "territories" | "keys"];
    return entries?.[code] ?? null;
  },

  /** The code pattern for a display-name kind ("Language: {0}" /
   * "Script: {0}" / "Region: {0}" — the {0} stays the host's to fill;
   * rhoella/rhoella#171). Null for a locale the package lacks; loud for
   * an unknown kind. */
  codePattern(kind: string, locale: string): string | null {
    if (!["language", "script", "territory"].includes(kind)) {
      throw new CldrError(`unknown code pattern kind ${JSON.stringify(kind)} (language, script, territory)`);
    }
    const key = resolve(locale, Cldr.displayNameLocales());
    if (!key) return null;
    const artifact = loadArtifact(`display-names/${key}.json`) as {
      code_patterns?: Record<string, string>;
    };
    return artifact.code_patterns?.[kind] ?? null;
  },

  /** The locale display pattern (rhoella/rhoella#437): the three CLDR
   * patterns a host composes localized display names with —
   * locale_pattern ("{0} ({1})"), locale_separator ("{0}, {1}") and
   * locale_key_type_pattern ("{0}: {1}"). Null for a locale the package
   * lacks. */
  localeDisplayPattern(locale: string): Record<string, string> | null {
    const key = resolve(locale, Cldr.displayNameLocales());
    if (!key) return null;
    const artifact = loadArtifact(`display-names/${key}.json`) as {
      locale_display_pattern?: Record<string, string>;
    };
    return artifact.locale_display_pattern ?? null;
  },

  /** The subdivision display names (rhoella/rhoella#435): the CLDR
   * cldr-subdivisions-full record through the subtag ladder — names
   * (code → display name), locale and inherited_from. English carries
   * the full table; the other locales the localized entries they
   * define. Null for a locale the package carries none for. */
  subdivisionNames(locale: string): Record<string, unknown> | null {
    const artifact = loadArtifact("subdivision-names.json") as {
      locales?: Record<string, Record<string, unknown>>;
    };
    const locales = artifact.locales ?? {};
    const key = resolve(locale, Object.keys(locales));
    return key !== null ? locales[key] ?? null : null;
  },

  /** One subdivision display name (rhoella/rhoella#435): null for an
   * unknown code or locale. */
  subdivisionName(code: string, locale: string): string | null {
    const record = Cldr.subdivisionNames(locale) as { names?: Record<string, string> } | null;
    return record?.names?.[code] ?? null;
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
    const { decimal_pattern: _pattern, percent_pattern: _percent, currency_pattern: _currency, ...rest } = record;
    return {
      ...rest,
      minimum_grouping_digits: Number(record["minimum_grouping_digits"] ?? 0),
      patterns: {
        decimal: pattern,
        percent: (record["percent_pattern"] ?? null) as string | null,
        currency: (record["currency_pattern"] ?? null) as string | null,
      },
      grouping: groupingSizes(pattern ?? ""),
    };
  },

  /** The remaining number config for a locale (rhoella/rhoella#436): the
   * scientific format pattern, the rational (fraction) patterns and the
   * misc patterns (approximately / atLeast / atMost / range) — beside
   * the decimal/percent/currency patterns of numberSymbols. Null for a
   * locale the package lacks. */
  numberPatterns(locale: string): Record<string, unknown> | null {
    const table = (loadArtifact("number-patterns.json") as {
      locales: Record<string, Record<string, unknown>>;
    })["locales"];
    const key = resolve(locale, Object.keys(table));
    return key !== null ? table[key] ?? null : null;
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
    if (!LIST_STYLES.includes(style)) {
      throw new CldrError(
        `unknown list style ${JSON.stringify(style)} (standard, short, narrow)`,
      );
    }
    const baseType = LIST_TYPES[conj];
    if (!baseType) {
      throw new CldrError(`unknown list conjunction ${JSON.stringify(conj)}`);
    }
    // The width variants refine the conjunction's base type (en
    // standard-short: "{0}, & {1}"); a locale that lacks the variant
    // falls to the base type, then to the bare ", " join.
    const styleName = String(style);
    const type = styleName === "standard" ? baseType : `${baseType}-${styleName}`;
    const key = resolve(locale, Cldr.listLocales());
    const table = key ? Cldr.listPatterns()[key]?.["types"] : undefined;
    const patterns =
      table?.[type] ?? (styleName === "standard" ? undefined : table?.[baseType]);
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

  /** The RBNF discovery surface: the locale's public rulesets — the
   * baked groups' single-% entries with the prefix stripped, the names
   * spellout/ordinal accept — and the roles map (the bake's citation
   * cardinal/ordinal as bare names, null where CLDR has none). Private
   * %% rulesets stay out: mid-word glue that renders nonsense on direct
   * entry. Throws CldrError for a locale the package lacks. */
  rbnfRulesets(locale: string): { roles: Record<string, string | null>; rulesets: string[] } {
    const data = Cldr.rbnf(locale) as Record<string, Record<string, unknown>> | null;
    if (!data) throw new CldrError(noLocaleMessage(locale, "rbnf"));

    const roles: Record<string, string | null> = {};
    const rawRoles = (data["roles"] ?? {}) as Record<string, string | null>;
    for (const role of Object.keys(rawRoles)) {
      const path = rawRoles[role];
      roles[role] = path === null ? null
        : path.slice(path.indexOf("/") + 1).replace(/^%/, "");
    }

    const rulesets: string[] = [];
    for (const groupName of ["OrdinalRules", "SpelloutRules"]) {
      const group = data[groupName] as Record<string, unknown> | undefined;
      if (!group) continue;
      for (const key of Object.keys(group)) {
        if (key.startsWith("%%")) continue;
        const name = key.replace(/^%/, "");
        if (!rulesets.includes(name)) rulesets.push(name);
      }
    }
    return { roles, rulesets };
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

  manifest(): CldrManifest {
    if (Data.manifest === null) {
      const read = requireReader();
      Data.manifest = deepFreeze(JSON.parse(read("manifest.json"))) as CldrManifest;
    }
    return Data.manifest;
  },

  delimiterLocales(): string[] {
    return Data.index("delimiters", () =>
      Object.keys(Cldr.manifest().artifacts)
        .filter((path) => path.startsWith("delimiters/"))
        .map((path) => path.slice("delimiters/".length, -".json".length)));
  },

  calendarLocales(): string[] {
    return Data.index("calendars", () => artifactLocaleKeys(/^calendars\/(.+)\.json$/));
  },

  displayNameLocales(): string[] {
    return Data.index("display-names", () =>
      artifactLocaleKeys(/^display-names\/(.+)\.json$/).filter((key) => key !== "manifest"));
  },

  listLocales(): string[] {
    return Data.index("list-patterns", () => Object.keys(Cldr.listPatterns()));
  },

  rbnfLocales(): string[] {
    return Data.index("rbnf", () => artifactLocaleKeys(/^rbnf\/(.+)\.json$/));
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

function dayPeriodMinutes(time: string, allow24 = false): number {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (minute <= 59 && (hour <= 23 || (allow24 && hour === 24 && minute === 0))) {
      return hour * 60 + minute;
    }
  }
  throw new CldrError(`invalid time ${JSON.stringify(time)} (HH:MM, 00:00-23:59)`);
}

function unitPreferenceUsage(
  usages: Record<string, Record<string, unknown>[]>,
  usage: string,
): Record<string, unknown>[] | null {
  let name = usage;
  while (name !== "default") {
    if (Object.prototype.hasOwnProperty.call(usages, name)) return usages[name];
    const dash = name.lastIndexOf("-");
    name = dash >= 0 ? name.slice(0, dash) : "default";
  }
  return Object.prototype.hasOwnProperty.call(usages, "default")
    ? usages["default"]
    : null;
}

function parseLocaleId(locale: string): [string, string | null, string | null] {
  const parts = locale.replace(/_/g, "-").split("-");
  const language = (parts[0] ?? "").toLowerCase();
  let script: string | null = null;
  let region: string | null = null;
  for (const part of parts.slice(1)) {
    if (script === null && /^[A-Za-z]{4}$/.test(part)) {
      script = part[0].toUpperCase() + part.slice(1).toLowerCase();
    } else if (region === null && (/^[A-Za-z]{2}$/.test(part) || /^[0-9]{3}$/.test(part))) {
      region = part.toUpperCase();
    }
  }
  if (script === "Zzzz") script = null;
  if (region === "ZZ") region = null;
  return [language, script, region];
}

function maximizeLocaleIn(table: Record<string, string>, locale: string): string | null {
  const [language, script, region] = parseLocaleId(locale);
  if (language === "") return null;
  if (language !== "und" && script !== null && region !== null) {
    return `${language}-${script}-${region}`;
  }
  const keys: string[] = [];
  if (script !== null && region !== null) keys.push(`${language}-${script}-${region}`);
  if (script !== null) keys.push(`${language}-${script}`);
  if (region !== null) keys.push(`${language}-${region}`);
  keys.push(language);
  let match: string | undefined;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(table, key)) {
      match = table[key];
      break;
    }
  }
  if (match === undefined) return null;
  const [mLanguage, mScript, mRegion] = match.split("-");
  const outLanguage = language === "und" ? mLanguage : language;
  return `${outLanguage}-${script ?? mScript}-${region ?? mRegion}`;
}

type LanguageMatchFields = [string, string | null, string | null];

function languageMatchFields(
  locale: string,
  likely: Record<string, string>,
): LanguageMatchFields {
  const [language, script, region] = parseLocaleId(locale);
  if (language !== "und") {
    const maximum = maximizeLocaleIn(likely, locale);
    if (maximum !== null) return parseLocaleId(maximum);
  }
  return [language, script, region];
}

function languageMatchRuleMatches(
  rule: Record<string, unknown>,
  desiredFields: LanguageMatchFields,
  supportedFields: LanguageMatchFields,
  regions: Record<string, string[]>,
): boolean {
  const desiredPattern = String(rule.desired ?? "").split("-");
  const supportedPattern = String(rule.supported ?? "").split("-");
  if (
    languageMatchPattern(desiredPattern, desiredFields, regions) &&
    languageMatchPattern(supportedPattern, supportedFields, regions)
  ) {
    return true;
  }
  if (rule.oneway === true) return false;
  return (
    languageMatchPattern(desiredPattern, supportedFields, regions) &&
    languageMatchPattern(supportedPattern, desiredFields, regions)
  );
}

function languageMatchPattern(
  pattern: string[],
  fields: LanguageMatchFields,
  regions: Record<string, string[]>,
): boolean {
  return pattern.every((part, index) =>
    languageMatchField(part, fields[index] ?? null, regions),
  );
}

function languageMatchField(
  part: string,
  value: string | null,
  regions: Record<string, string[]>,
): boolean {
  if (part === "*") return true;
  if (part.startsWith("$!")) {
    const items = regions[`$${part.slice(2)}`] ?? [];
    return value === null || !items.includes(value);
  }
  if (part.startsWith("$")) {
    const items = regions[part] ?? [];
    return value !== null && items.includes(value);
  }
  return value === part;
}

interface AliasFields {
  l: string[];
  s: string[];
  r: string[];
  v: string[];
}

function aliasScriptSubtag(part: string): boolean {
  return /^[A-Za-z]{4}$/.test(part);
}

function aliasRegionSubtag(part: string): boolean {
  return /^[A-Za-z]{2}$/.test(part) || /^[0-9]{3}$/.test(part);
}

function canonicalFields(id: string): AliasFields | null {
  if (id === "") return null;
  const parts = id.split("-");
  const fields: AliasFields = { l: [], s: [], r: [], v: [] };
  let index = 0;
  if (parts[0].toLowerCase() === "root") {
    fields.l.push(parts[0]);
    index = 1;
  } else if (aliasScriptSubtag(parts[0])) {
    index = 0;
  } else {
    fields.l.push(parts[0].toLowerCase());
    index = 1;
  }
  for (const part of parts.slice(index)) {
    if (fields.s.length === 0 && aliasScriptSubtag(part)) {
      fields.s.push(part[0].toUpperCase() + part.slice(1).toLowerCase());
    } else if (fields.r.length === 0 && aliasRegionSubtag(part)) {
      fields.r.push(part.toUpperCase());
    } else {
      fields.v.push(part.toLowerCase());
    }
  }
  fields.v = Array.from(new Set(fields.v)).sort();
  if (fields.l.length === 1 && fields.l[0] === "und") fields.l = [];
  return fields;
}

function aliasRuleMatches(
  rule: { type: Record<string, string[]> },
  fields: AliasFields,
): boolean {
  const keys = ["l", "s", "r", "v"] as const;
  return keys.every((field) =>
    (rule.type[field] ?? []).every((value) => fields[field].includes(value)),
  );
}

function applyAliasRule(
  rule: { type: Record<string, string[]>; repl: Record<string, string[]> },
  fields: AliasFields,
  likely: Record<string, string>,
): void {
  for (const field of ["l", "s", "v"] as const) {
    const typeValues = rule.type[field] ?? [];
    const replValues = rule.repl[field] ?? [];
    if (typeValues.length > 0) {
      const next = fields[field].filter((value) => !typeValues.includes(value));
      for (const replacement of replValues) {
        if (!next.includes(replacement)) next.push(replacement);
      }
      fields[field] = next;
    } else if (fields[field].length === 0 && replValues.length > 0) {
      fields[field] = [...replValues];
    }
  }
  const typeRegions = rule.type.r ?? [];
  const replRegions = rule.repl.r ?? [];
  let candidates: string[];
  if (typeRegions.length > 0) {
    const next = fields.r.filter((value) => !typeRegions.includes(value));
    for (const replacement of replRegions) {
      if (!next.includes(replacement)) next.push(replacement);
    }
    candidates = next;
  } else if (fields.r.length === 0 && replRegions.length > 0) {
    candidates = [...replRegions];
  } else {
    candidates = [...fields.r];
  }
  if (candidates.length > 1) {
    candidates = [aliasTerritoryException(candidates, fields, likely)];
  }
  fields.r = candidates;
}

function aliasTerritoryException(
  candidates: string[],
  fields: AliasFields,
  likely: Record<string, string>,
): string {
  const language = fields.l[0];
  if (language === undefined) return candidates[0];
  const key = fields.s[0] !== undefined ? `${language}-${fields.s[0]}` : language;
  const resolved = likely[key] ?? likely[language];
  if (resolved !== undefined) {
    const region = resolved.split("-")[2];
    if (region !== undefined && candidates.includes(region)) return region;
  }
  return candidates[0];
}

function canonicalId(fields: AliasFields): string {
  const parts: string[] = [fields.l[0] ?? "und"];
  if (fields.s.length > 0) parts.push(fields.s[0]);
  if (fields.r.length > 0) parts.push(fields.r[0]);
  parts.push(...[...fields.v].sort());
  return parts.join("-");
}

function timeZoneWidthKind(width: string, kind: string): [string, string] {
  const w = String(width);
  if (!TIME_ZONE_WIDTHS.includes(w)) {
    throw new CldrError(`unknown time zone width ${JSON.stringify(w)} (long, short)`);
  }
  const k = String(kind);
  if (!TIME_ZONE_KINDS.includes(k)) {
    throw new CldrError(
      `unknown time zone kind ${JSON.stringify(k)} (generic, standard, daylight)`,
    );
  }
  return [w, k];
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
  const cached = Data.artifacts.get(path);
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
  Data.artifacts.set(path, parsed);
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
  let group = Context.groups.get(cacheKey);
  if (group === undefined) {
    group = new Group(data[groupName] as Record<string, Record<string, string>>, locale);
    Context.groups.set(cacheKey, group);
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
