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
import {
  JA_JSON,
  MANIFEST_JSON,
  ZH_CN_JSON,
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
  ["ja", JA_JSON],
  ["zh-CN", ZH_CN_JSON],
  ["zho-Hant-TW", ZHO_HANT_TW_JSON],
  ["zho-Hant-HK", ZHO_HANT_HK_JSON],
]);

interface ProfileData {
  [key: string]: unknown;
}

const loaded = new Map<string, ProfileData>();
interface FamilyManifest {
  schema: string;
  profiles: Record<string, { file: string; sha256: string }>;
}
let manifest: FamilyManifest | null = null;

function familyManifest(): FamilyManifest {
  if (manifest) return manifest;
  const parsed = JSON.parse(MANIFEST_JSON) as FamilyManifest;
  if (parsed.schema !== SCHEMA) {
    throw new PunctuationError(
      `the punctuation family manifest carries schema ${parsed.schema}, not ${SCHEMA}`,
    );
  }
  manifest = parsed;
  return manifest;
}

function loadProfile(locale: string): ProfileData {
  const cached = loaded.get(locale);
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
  loaded.set(locale, data);
  return data;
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

function buildAliases(): Map<string, string> {
  const map = new Map<string, string>();
  for (const locale of familyManifest().profiles ? Object.keys(familyManifest().profiles) : []) {
    const aliases = (loadProfile(locale).aliases as string[] | undefined) ?? [];
    for (const tag of aliases) map.set(tag, locale);
  }
  return map;
}

function resolve(locale: string): string | null {
  const tags = locale.replace(/_/g, "-").split("-");
  let aliases: Map<string, string> | null = null;
  while (tags.length > 0) {
    const candidate = tags.join("-");
    if (FILES.has(candidate)) return candidate;
    if (!aliases) aliases = buildAliases();
    const hit = aliases.get(candidate);
    if (hit) return hit;
    tags.pop();
  }
  return null;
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
 * variant by default. Config data only; the renderer realizes the text.
 * The returned object is frozen, like the reference's deep-frozen hash. */
export function punctuationProfile(locale: string, variant?: string): Record<string, unknown> {
  const data = loadProfile(resolved(locale));
  const variants = (data.variants as Record<string, Record<string, unknown>>) ?? {};
  const name = variant ?? (data.default_variant as string);
  const found = variants[name];
  if (!found) {
    throw new PunctuationError(
      `no punctuation variant ${JSON.stringify(name)} for ${JSON.stringify(resolved(locale))} (carries: ${Object.keys(variants).join(", ")})`,
    );
  }
  return deepFreeze(structuredClone(found));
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
