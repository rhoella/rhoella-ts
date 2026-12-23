/**
 * The construct-typed punctuation profiles (rhoella#90/#93): the port of
 * the reference's `Rhoella::Punctuation`. The profiles are l10n CONFIG a
 * renderer reads — nothing here inserts a mark into text or decides
 * where a sentence ends.
 *
 * The family ships inside the package (`punctuation-data.ts`, the suite
 * snapshot's canonical JSON) and mirrors the sealed gem profiles; every
 * file is checksum-verified against the family's own manifest on first
 * use, and a profile that violates the fixed construct inventory is a
 * named error, never a nil deep in a renderer.
 *
 * Resolution: the alias rungs first (`ja-JP`→`ja`, `zh`→`zh-CN`), then
 * right-subtag stripping (`ja-JP-u-ca-japanese`→`ja-JP`→`ja`), exactly
 * the reference's ladder — a locale tag is not a tradition, and there is
 * never a silent fallback to another locale's punctuation.
 */

import { sha256Hex } from "./sha256.js";
import { FluentError } from "./errors.js";
import { Data } from "./data.js";
import {
  ARA_ARAB_JSON,
  DEU_LATN_JSON,
  ENG_LATN_JSON,
  EST_LATN_JSON,
  FRA_LATN_JSON,
  JPN_JPAN_JSON,
  MANIFEST_JSON,
  RUS_CYRL_JSON,
  SPA_LATN_JSON,
  ZHO_HANS_JSON,
  ZHO_HANT_HK_JSON,
  ZHO_HANT_TW_JSON,
} from "./punctuation-data.js";

/** Raised when the profiles cannot serve a request: a locale or variant
 * they lack (naming what is available), a broken or missing seal, a
 * shape that violates the fixed construct inventory. */
export class PunctuationError extends FluentError {
  constructor(message: string) {
    super(message);
    this.name = "PunctuationError";
  }
}

/** The schema tag a profile file must carry. */
const SCHEMA = "rhoella.punctuation/v1";

/** The construct inventory every profile carries: a profile may declare
 * a construct unused but may neither omit one nor invent a new one. */
const CONSTRUCTS = [
  "sentence",
  "pause",
  "forbidden_marks",
  "unused_marks",
  "quote",
  "parenthetical",
  "label",
  "range",
  "ellipsis",
  "repetition",
  "dash",
  "emphasis",
  "proper_name",
  "separator",
  "slash",
  "title",
  "list_marker",
  "reference",
  "boundary_spacing",
  "position",
] as const;

const FILES = new Map<string, string>([
  ["ara-Arab", ARA_ARAB_JSON],
  ["deu-Latn", DEU_LATN_JSON],
  ["eng-Latn", ENG_LATN_JSON],
  ["est-Latn", EST_LATN_JSON],
  ["fra-Latn", FRA_LATN_JSON],
  ["jpn-Jpan", JPN_JPAN_JSON],
  ["rus-Cyrl", RUS_CYRL_JSON],
  ["spa-Latn", SPA_LATN_JSON],
  ["zho-Hans", ZHO_HANS_JSON],
  ["zho-Hant-TW", ZHO_HANT_TW_JSON],
  ["zho-Hant-HK", ZHO_HANT_HK_JSON],
]);

interface ProfileData {
  [key: string]: unknown;
}

interface FamilyManifest {
  schema: string;
  profiles: Record<string, { file: string; sha256: string }>;
}

// The family manifest and the verified profiles are global read-only data:
// they live in the Data layer (./data.js), shared by identity and reset
// with the rest of the package when the source changes.
function familyManifest(): FamilyManifest {
  if (Data.punctuationManifest) return Data.punctuationManifest;
  const parsed = JSON.parse(MANIFEST_JSON) as FamilyManifest;
  if (parsed.schema !== SCHEMA) {
    throw new PunctuationError(
      `the punctuation family manifest carries schema ${parsed.schema}, not ${SCHEMA}`,
    );
  }
  Data.punctuationManifest = parsed;
  return Data.punctuationManifest;
}

function loadProfile(locale: string): ProfileData {
  const cached = Data.profiles.get(locale) as ProfileData | undefined;
  if (cached) return cached;
  const entry = familyManifest().profiles[locale];
  if (!entry) {
    throw new PunctuationError(`profile ${JSON.stringify(locale)} is not in the seal`);
  }
  const raw = FILES.get(locale);
  if (raw === undefined) {
    throw new PunctuationError(`profile ${JSON.stringify(locale)} is sealed but not bundled`);
  }
  const actual = sha256Hex(raw);
  if (actual !== entry.sha256) {
    throw new PunctuationError(
      `checksum mismatch for ${JSON.stringify(entry.file)}: expected ${entry.sha256}, got ${actual} — the sealed profile was modified`,
    );
  }
  const data = JSON.parse(raw) as ProfileData;
  validate(data, locale);
  materialize(data);
  Data.profiles.set(locale, data);
  return data;
}

/** A construct that declares named alternatives (default_form + forms, the
 * 甲式/乙式 shape) materializes its DEFAULT form onto the construct: every
 * construct carries its active shape directly, `selected_form` records the
 * choice for the override tier (rhoella#103), and the forms map survives
 * beside it for the override validation. */
function materialize(data: ProfileData): void {
  for (const variant of Object.values((data.variants as Record<string, ProfileData>) ?? {})) {
    const constructs = (variant.constructs as Record<string, Record<string, unknown>>) ?? {};
    for (const [name, construct] of Object.entries(constructs)) {
      const forms = construct.forms as Record<string, Record<string, unknown>> | undefined;
      const fallback = construct.default_form as string | undefined;
      if (!forms || !fallback) continue;
      const selected = forms[fallback];
      if (!selected) {
        throw new PunctuationError(
          `construct ${JSON.stringify(name)} names default form ${JSON.stringify(fallback)}, which its forms do not carry`,
        );
      }
      constructs[name] = deepMerge(
        Object.fromEntries(Object.entries(construct).filter(([k]) => k !== "forms")),
        selected,
      );
      (constructs[name] as Record<string, unknown>).selected_form = fallback;
      (constructs[name] as Record<string, unknown>).forms = forms;
    }
  }
}

/** A profile is read through fixed paths, so its shape is part of the
 * contract: the schema tag, the locale, the default variant and the full
 * construct inventory in every variant. */
function validate(data: ProfileData, locale: string): void {
  if (data.schema !== SCHEMA) {
    throw new PunctuationError(`profile ${JSON.stringify(locale)} does not carry schema ${SCHEMA}`);
  }
  if (data.locale !== locale) {
    throw new PunctuationError(`profile ${JSON.stringify(locale)} does not name its own locale`);
  }
  const languageCode = data.languageCode as string | undefined;
  const scriptCode = data.scriptCode as string | undefined;
  if (!languageCode) {
    throw new PunctuationError(`profile ${JSON.stringify(locale)} carries no languageCode`);
  }
  if (!scriptCode) {
    throw new PunctuationError(`profile ${JSON.stringify(locale)} carries no scriptCode`);
  }
  if (!locale.startsWith(`${languageCode}-${scriptCode}`)) {
    throw new PunctuationError(
      `profile ${JSON.stringify(locale)} does not start with its own identity ${languageCode}-${scriptCode}`,
    );
  }
  const variants = data.variants as Record<string, unknown> | undefined;
  if (!variants || Object.keys(variants).length === 0) {
    throw new PunctuationError(`profile ${JSON.stringify(locale)} carries no variants`);
  }
  const fallback = data.default_variant as string | undefined;
  if (!fallback || !variants[fallback]) {
    throw new PunctuationError(
      `profile ${JSON.stringify(locale)} names default variant ${JSON.stringify(fallback)}, which it does not carry`,
    );
  }
  for (const [name, variant] of Object.entries(variants)) {
    const constructs = (variant as ProfileData).constructs as Record<string, unknown> | undefined;
    const keys = constructs ? Object.keys(constructs) : [];
    const missing = CONSTRUCTS.filter((c) => !keys.includes(c));
    const extra = keys.filter((c) => !(CONSTRUCTS as readonly string[]).includes(c));
    if (missing.length || extra.length) {
      throw new PunctuationError(
        `variant ${locale}/${name} must carry exactly the construct inventory (missing: ${JSON.stringify(missing)}, unknown: ${JSON.stringify(extra)})`,
      );
    }
  }
}

/** The seal's legacy map (rhoella#102): legacy tags convert WHOLE, with a
 * loud warning — a Hant tag can never inherit the Simplified mapping. */
function legacyMap(): Record<string, string> {
  return (familyManifest() as unknown as { legacy?: Record<string, string> }).legacy ?? {};
}

function resolve(locale: string): string | null {
  const key = locale.replace(/_/g, "-");
  if (FILES.has(key)) return key;

  const legacy = legacyMap()[key];
  if (legacy) {
    console.error(
      `rhoella: the punctuation profile ${JSON.stringify(key)} is legacy — resolve ${JSON.stringify(legacy)} instead (the seal's legacy map)`,
    );
    return legacy;
  }

  return structuredMatch(key);
}

function resolveKey(locale: string, warnLegacy: boolean): string | null {
  const key = locale.replace(/_/g, "-");
  if (FILES.has(key)) return key;

  const legacy = legacyMap()[key];
  if (legacy) {
    if (warnLegacy) {
      console.error(
        `rhoella: the punctuation profile ${JSON.stringify(key)} is legacy — resolve ${JSON.stringify(legacy)} instead (the seal's legacy map)`,
      );
    }
    return legacy;
  }

  return structuredMatch(key);
}

function isScriptSubtag(tag: string): boolean {
  return tag.length === 4 && /^[A-Z][a-z]{3}$/.test(tag);
}

function isCountrySubtag(tag: string): boolean {
  return (tag.length === 2 && /^[A-Z]{2}$/.test(tag)) || (tag.length === 3 && /^\d{3}$/.test(tag));
}

/** Compose the effective tag from a locale plus optional script/region
 * arguments: the tag's own script/country win, then the region argument's
 * (a bare ISO 3166-1 / UN M.49 code or a full tag like "zh-HK"), then a
 * bare script argument. The reference's compose_tag (rhoella#162). */
function composeTag(locale: string, script?: string | null, region?: string | null): string {
  const raw = locale.replace(/_/g, "-");
  if ((script === undefined || script === null) && (region === undefined || region === null)) {
    return raw;
  }

  const parts = raw.split("-");
  const language = parts.shift();
  if (!language) return raw;

  const tagScript = parts.find(isScriptSubtag);
  const tagCountry = parts.find(isCountrySubtag);
  const [regScript, regCountry] = parseRegionArg(region);
  const argScript = script !== undefined && script !== null ? String(script) : null;
  const effScript = tagScript ?? regScript ?? (argScript !== null && isScriptSubtag(argScript) ? argScript : null);
  const effCountry = tagCountry ?? regCountry;
  return [language, effScript, effCountry].filter((p) => p !== null).join("-");
}

function parseRegionArg(region?: string | null): [string | null, string | null] {
  if (region === undefined || region === null || region === "") return [null, null];
  const parts = region.replace(/_/g, "-").split("-");
  if (parts.length === 1) {
    const code = parts[0];
    return [null, isCountrySubtag(code) ? code : null];
  }
  const rest = parts.slice(1);
  return [rest.find(isScriptSubtag) ?? null, rest.find(isCountrySubtag) ?? null];
}

/** Resolve a written-language identity to its canonical profile key, or
 * null when no profile matches unambiguously (rhoella#162). Pure lookup —
 * never raises on a miss and never warns. */
export function punctuationResolve(
  locale: string,
  script?: string | null,
  region?: string | null,
): string | null {
  if (locale === undefined || locale === null || locale.length === 0) return null;
  return resolveKey(composeTag(locale, script, region), false);
}

/** Canonical identity metadata for a resolvable locale: locale,
 * languageCode, scriptCode, countryCode (when region-bound), and
 * default_variant. Null when unresolvable (rhoella#162). */
export function punctuationMetadata(
  locale: string,
  script?: string | null,
  region?: string | null,
): Record<string, string> | null {
  const key = punctuationResolve(locale, script, region);
  if (!key) return null;

  const data = loadProfile(key);
  const out: Record<string, string> = {
    locale: (data.locale as string) ?? key,
  };
  if (data.languageCode !== undefined) out.languageCode = data.languageCode as string;
  if (data.scriptCode !== undefined) out.scriptCode = data.scriptCode as string;
  if (data.countryCode !== undefined) out.countryCode = data.countryCode as string;
  if (data.default_variant !== undefined) out.default_variant = data.default_variant as string;
  return out;
}

/** The language-level alias: a BCP-47 primary tag (ja, zh, en) to the
 * profile's ISO 639-2/3 languageCode, read off the verified profiles. */
function buildLanguageAliases(): Map<string, string> {
  const map = new Map<string, string>();
  for (const locale of FILES.keys()) {
    const profile = loadProfile(locale);
    const languageCode = (profile.languageCode as string) ?? locale;
    for (const tag of (profile.aliases as string[] | undefined) ?? []) {
      const primary = tag.replace(/_/g, "-").split("-")[0];
      map.set(primary, map.get(primary) ?? languageCode);
    }
    const primary = locale.split("-")[0];
    map.set(primary, map.get(primary) ?? languageCode);
  }
  return map;
}

/** The structured component match (rhoella#102, scriptful per rhoella#162):
 * the language exactly or through a language-level alias, the script EXACTLY;
 * the country refines first, and a single country-agnostic candidate resolves
 * whether or not a script or non-splitting region was stated (en-Latn,
 * ja-Jpan-JP) — ambiguous (zh-Hant, zho) and script-crossing (zh-Hant-CN)
 * tags stay named misses. */
function structuredMatch(request: string): string | null {
  const tags = request.split("-");
  const language = tags.shift();
  if (!language) return null;
  const script = tags.find((t) => t.length === 4);
  const country = tags.find((t) => t.length === 2 || /^\d{3}$/.test(t));

  const wantedLanguage = buildLanguageAliases().get(language);
  if (!wantedLanguage) return null;

  let candidates = [...FILES.keys()].filter((key) => {
    const profile = loadProfile(key);
    return (profile.languageCode as string) === wantedLanguage;
  });
  if (script) candidates = candidates.filter((key) => (loadProfile(key).scriptCode as string) === script);
  if (candidates.length === 0) return null;

  if (country) {
    const hit = candidates.find((key) => (loadProfile(key).countryCode as string) === country);
    if (hit) return hit;
  }

  if (candidates.length === 1 && !(loadProfile(candidates[0]).countryCode as string | undefined)) {
    return candidates[0];
  }

  return null; // ambiguous: the script or the region is undecidable
}

function resolved(locale: string): string {
  const hit = resolve(locale);
  if (hit) return hit;
  const available = Object.keys(familyManifest().profiles).join(", ");
  throw new PunctuationError(
    `no punctuation profile for locale ${JSON.stringify(locale)} (profiles carry: ${available})`,
  );
}

/** The profile set, in manifest order. */
export function punctuationLocales(): string[] {
  return Object.keys(familyManifest().profiles);
}

/** The traditions a locale carries, in profile order. */
export function punctuationVariants(locale: string): string[] {
  const data = loadProfile(resolved(locale));
  return Object.keys((data.variants as Record<string, unknown>) ?? {});
}

/** The profile for a locale and optional variant — the locale's default
 * variant by default. `overrides` (rhoella#103) is the document override
 * tier: a String names a whole form from the construct's own forms map,
 * an object merges structurally, and anything else is the loud miss.
 * The returned object is frozen, like the reference's deep-frozen hash. */
export function punctuationProfile(
  locale: string,
  variant?: string,
  overrides?: Record<string, unknown>,
): Record<string, unknown> {
  const data = loadProfile(resolved(locale));
  const variants = (data.variants as Record<string, Record<string, unknown>>) ?? {};
  const name = variant ?? (data.default_variant as string);
  const found = variants[name];
  if (!found) {
    throw new PunctuationError(
      `no punctuation variant ${JSON.stringify(name)} for ${JSON.stringify(resolved(locale))} (carries: ${Object.keys(variants).join(", ")})`,
    );
  }
  if (!overrides || Object.keys(overrides).length === 0) {
    return deepFreeze(structuredClone(found));
  }
  const resolvedOverrides = resolveOverrides(found, overrides, resolved(locale), name);
  return deepFreeze(
    structuredClone(deepMerge(found, { constructs: resolvedOverrides })),
  );
}

/** The override resolution (rhoella#103): a String selects a whole form
 * from the construct's own forms map (selected_form records it); an
 * object merges structurally; anything else is the loud miss. */
function resolveOverrides(
  variant: Record<string, unknown>,
  overrides: Record<string, unknown>,
  key: string,
  name: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [construct, value] of Object.entries(overrides)) {
    if (!(CONSTRUCTS as readonly string[]).includes(construct)) {
      throw new PunctuationError(
        `override ${JSON.stringify(construct)} for ${key}/${name} names no construct (the inventory carries: ${CONSTRUCTS.join(", ")})`,
      );
    }
    const constructData = (variant.constructs as Record<string, unknown>)?.[construct] as
      | Record<string, unknown>
      | undefined;
    const forms = constructData?.forms as Record<string, unknown> | undefined;
    if (typeof value === "string") {
      if (!forms || !forms[value]) {
        throw new PunctuationError(
          `override ${JSON.stringify(construct)} for ${key}/${name} names no form the profile carries (forms: ${forms ? Object.keys(forms).join(", ") : "none"})`,
        );
      }
      const merged = deepMerge(
        Object.fromEntries(Object.entries(constructData ?? {}).filter(([k]) => k !== "forms")),
        forms[value] as Record<string, unknown>,
      );
      merged.selected_form = value;
      merged.forms = forms;
      out[construct] = merged;
    } else if (value !== null && typeof value === "object") {
      out[construct] = deepMerge(constructData ?? {}, value as Record<string, unknown>);
    } else {
      throw new PunctuationError(
        `override ${JSON.stringify(construct)} for ${key}/${name} is ${JSON.stringify(value)} — name a form the profile carries or merge a structure; the profile does not accept prose`,
      );
    }
  }
  return out;
}

/** The structural deep-merge (the override tier's object case). */
function deepMerge(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const existing = out[key];
    out[key] =
      existing !== null && typeof existing === "object" && !Array.isArray(existing) &&
      value !== null && typeof value === "object" && !Array.isArray(value)
        ? deepMerge(existing as Record<string, unknown>, value as Record<string, unknown>)
        : value;
  }
  return out;
}

/** Verify every profile against the seal (the reference's `verify!`). */
export function punctuationVerify(): true {
  for (const locale of punctuationLocales()) loadProfile(locale);
  return true;
}

/** The canonical JSON of a profile variant — compact separators, keys
 * sorted recursively. The punctuation vectors carry this value's sha256;
 * the digest is language-neutral (verified against the reference's Ruby
 * and Python serializers). */
export function punctuationCanonicalJson(value: unknown): string {
  let out = "";
  render(value);
  return out;

  function render(value: unknown): void {
    if (Array.isArray(value)) {
      out += "[";
      value.forEach((item, i) => {
        if (i > 0) out += ",";
        render(item);
      });
      out += "]";
      return;
    }
    if (value !== null && typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      );
      out += "{";
      entries.forEach(([key, val], i) => {
        if (i > 0) out += ",";
        out += JSON.stringify(key);
        out += ":";
        render(val);
      });
      out += "}";
      return;
    }
    out += JSON.stringify(value);
  }
}

/** The digest the vectors carry: sha256 of the canonical JSON. */
export function punctuationProfileDigest(value: unknown): string {
  return sha256Hex(punctuationCanonicalJson(value));
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}
