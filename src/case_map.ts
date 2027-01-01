/**
 * Unicode 18.0.0 locale-aware case mapping (rhoella/rhoella#495,
 * rhoella/rhoella#496): the full case mappings of the Unicode Character
 * Database — the simple one-to-one mappings of UnicodeData.txt, the
 * unconditional and conditional entries of SpecialCasing.txt, and the
 * full case folding of CaseFolding.txt — read from the sealed
 * casing.json artifact (rhoella-cldr 0.2.58). The conditional rules
 * (Final_Sigma, After_Soft_Dotted, More_Above, Before_Dot, After_I,
 * Not_Before_Dot) read the Unicode properties from the sealed
 * unicode-properties.json artifact: Cased, Case_Ignorable, Soft_Dotted
 * and the canonical combining classes. No host upcase/lowercase is
 * consulted: the tables are the data.
 *
 * Port of the Ruby reference reference/ruby/rhoella/case_map.rb. The
 * tables are the shared Data layer (Cldr.casing / Cldr.unicodeProperties);
 * the parsed lookup tables are per-Context compiled state
 * (Context.caseMap, dropped with the data).
 */
import { Cldr } from "./cldr.js";
import { Context } from "./context.js";
import { wordBoundaries } from "./segmentation.js";

export type CaseMapType = "upper" | "lower" | "title" | "fold";

const TYPES: readonly string[] = ["upper", "lower", "title", "fold"];
const TURKIC: readonly string[] = ["tr", "az"];

type Range = readonly [number, number];

interface SpecialEntry {
  language: string | null;
  condition: string | null;
  lower: number[];
  title: number[];
  upper: number[];
}

/** The parsed casing tables: integer-keyed maps built once per Context
 * from the sealed artifacts. Upper/lower/title map a code point to one
 * code point; special entries select by language and condition, and an
 * empty mapping list is a deletion. */
interface CaseTables {
  simpleUpper: Map<number, number>;
  simpleLower: Map<number, number>;
  simpleTitle: Map<number, number>;
  fold: Map<number, number[]>;
  foldTurkic: Map<number, number[]>;
  special: Map<number, SpecialEntry[]>;
  cased: Range[];
  caseIgnorable: Range[];
  softDotted: Range[];
  /** The nonzero combining-class ranges as a lo-sorted [lo, hi, ccc] list. */
  ccc: Array<[number, number, number]>;
}

function hexOf(token: string): number {
  return parseInt(token.replace(/^U\+/, ""), 16);
}

function simpleMap(source: Record<string, string> | undefined): Map<number, number> {
  const out = new Map<number, number>();
  for (const [from, to] of Object.entries(source ?? {})) out.set(hexOf(from), hexOf(to));
  return out;
}

function foldMap(source: Record<string, string[]> | undefined): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const [from, to] of Object.entries(source ?? {})) {
    out.set(hexOf(from), to.map(hexOf));
  }
  return out;
}

function rangesOf(properties: Record<string, Record<string, unknown>>, name: string): Range[] {
  const value = properties[name]?.["True"];
  return Array.isArray(value) ? (value as Range[]) : [];
}

/** The nonzero combining-class ranges, as a lo-sorted [lo, hi, ccc] list
 * (the classes partition the code points). */
function buildCcc(byClass: Record<string, unknown>): Array<[number, number, number]> {
  const ranges: Array<[number, number, number]> = [];
  for (const [klass, list] of Object.entries(byClass ?? {})) {
    const value = parseInt(klass, 10);
    if (!Number.isFinite(value) || value === 0) continue;
    if (!Array.isArray(list)) continue;
    for (const entry of list as Range[]) ranges.push([entry[0], entry[1], value]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  return ranges;
}

function specialOrder(a: SpecialEntry, b: SpecialEntry): number {
  const langA = a.language ? 0 : 1;
  const langB = b.language ? 0 : 1;
  if (langA !== langB) return langA - langB;
  const condA = a.condition ? 0 : 1;
  const condB = b.condition ? 0 : 1;
  if (condA !== condB) return condA - condB;
  const la = a.language ?? "";
  const lb = b.language ?? "";
  if (la !== lb) return la < lb ? -1 : 1;
  const ca = a.condition ?? "";
  const cb = b.condition ?? "";
  if (ca !== cb) return ca < cb ? -1 : 1;
  return 0;
}

function buildTables(): CaseTables {
  const casing = Cldr.casing() as {
    simple?: {
      upper?: Record<string, string>;
      lower?: Record<string, string>;
      title?: Record<string, string>;
    };
    special?: Array<{
      code: string;
      language?: string | null;
      condition?: string | null;
      lower?: string[];
      title?: string[];
      upper?: string[];
    }>;
    folding?: { default?: Record<string, string[]>; turkic?: Record<string, string[]> };
  };
  const props = Cldr.unicodeProperties() as {
    properties?: Record<string, Record<string, unknown>>;
  };
  const properties = props.properties ?? {};

  const special = new Map<number, SpecialEntry[]>();
  for (const entry of casing.special ?? []) {
    const cp = hexOf(entry.code);
    const record: SpecialEntry = {
      language: entry.language ?? null,
      condition: entry.condition ?? null,
      lower: (entry.lower ?? []).map(hexOf),
      title: (entry.title ?? []).map(hexOf),
      upper: (entry.upper ?? []).map(hexOf),
    };
    const list = special.get(cp);
    if (list) list.push(record);
    else special.set(cp, [record]);
  }
  for (const list of special.values()) list.sort(specialOrder);

  return {
    simpleUpper: simpleMap(casing.simple?.upper),
    simpleLower: simpleMap(casing.simple?.lower),
    simpleTitle: simpleMap(casing.simple?.title),
    fold: foldMap(casing.folding?.default),
    foldTurkic: foldMap(casing.folding?.turkic),
    special,
    cased: rangesOf(properties, "Cased"),
    caseIgnorable: rangesOf(properties, "Case_Ignorable"),
    softDotted: rangesOf(properties, "Soft_Dotted"),
    ccc: buildCcc((properties["Canonical_Combining_Class"] ?? {}) as Record<string, unknown>),
  };
}

/** The parsed casing tables in this Context (compiled state): built from
 * the sealed casing.json and unicode-properties.json artifacts. */
function caseTables(): CaseTables {
  const key = "cldr/case_map/tables";
  let tables = Context.caseMap.get(key) as CaseTables | undefined;
  if (tables === undefined) {
    tables = buildTables();
    Context.caseMap.set(key, tables);
  }
  return tables;
}

function inRanges(ranges: readonly Range[], cp: number): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid];
    if (cp < range[0]) hi = mid - 1;
    else if (cp > range[1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/** The canonical combining class of a code point (0 when unlisted). */
function cccOf(tables: CaseTables, cp: number): number {
  const ranges = tables.ccc;
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid];
    if (cp < range[0]) hi = mid - 1;
    else if (cp > range[1]) lo = mid + 1;
    else return range[2];
  }
  return 0;
}

function normalizeType(type: unknown): CaseMapType {
  const name = String(type);
  if (TYPES.includes(name)) return name as CaseMapType;
  throw new RangeError(
    `unknown case_map type ${JSON.stringify(type)} (types: ${TYPES.join(", ")})`,
  );
}

function languageOf(locale: string | null | undefined): string | null {
  if (locale == null) return null;
  const lang = String(locale).replace(/_/g, "-").split("-")[0];
  return lang === "" ? null : lang.toLowerCase();
}

function codePoints(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) out.push(ch.codePointAt(0) as number);
  return out;
}

function fromCodePoints(cps: readonly number[]): string {
  if (cps.length === 0) return "";
  let out = "";
  const chunk = 8192;
  for (let i = 0; i < cps.length; i += chunk) {
    out += String.fromCodePoint(...cps.slice(i, i + chunk));
  }
  return out;
}

/** The index of the previous character with combining class 0 or 230
 * (the characters between may be removed), or -1. */
function previousAnchor(tables: CaseTables, index: number, cps: readonly number[]): number {
  let j = index - 1;
  while (j >= 0) {
    const klass = cccOf(tables, cps[j]);
    if (klass === 0 || klass === 230) break;
    j -= 1;
  }
  return j;
}

/** The index of the next character with combining class 0 or 230, or
 * cps.length. */
function nextAnchor(tables: CaseTables, index: number, cps: readonly number[]): number {
  let k = index + 1;
  while (k < cps.length) {
    const klass = cccOf(tables, cps[k]);
    if (klass === 0 || klass === 230) break;
    k += 1;
  }
  return k;
}

/** Final_Sigma: preceded by a cased letter and zero or more case-ignorable
 * characters, and not followed by zero or more case-ignorable characters
 * and a cased letter. */
function finalSigma(tables: CaseTables, index: number, cps: readonly number[]): boolean {
  let j = index - 1;
  while (j >= 0 && inRanges(tables.caseIgnorable, cps[j])) j -= 1;
  if (!(j >= 0 && inRanges(tables.cased, cps[j]))) return false;
  let k = index + 1;
  while (k < cps.length && inRanges(tables.caseIgnorable, cps[k])) k += 1;
  return !(k < cps.length && inRanges(tables.cased, cps[k]));
}

function afterSoftDotted(tables: CaseTables, index: number, cps: readonly number[]): boolean {
  const j = previousAnchor(tables, index, cps);
  return j >= 0 && inRanges(tables.softDotted, cps[j]);
}

function afterI(tables: CaseTables, index: number, cps: readonly number[]): boolean {
  const j = previousAnchor(tables, index, cps);
  return j >= 0 && cps[j] === 0x0049;
}

function moreAbove(tables: CaseTables, index: number, cps: readonly number[]): boolean {
  const k = nextAnchor(tables, index, cps);
  return k < cps.length && cccOf(tables, cps[k]) === 230;
}

function beforeDot(tables: CaseTables, index: number, cps: readonly number[]): boolean {
  const k = nextAnchor(tables, index, cps);
  return k < cps.length && cps[k] === 0x0307;
}

function conditionHolds(
  tables: CaseTables,
  condition: string,
  index: number,
  cps: readonly number[],
): boolean {
  switch (condition) {
    case "Final_Sigma":
      return finalSigma(tables, index, cps);
    case "After_Soft_Dotted":
      return afterSoftDotted(tables, index, cps);
    case "More_Above":
      return moreAbove(tables, index, cps);
    case "Before_Dot":
      return beforeDot(tables, index, cps);
    case "After_I":
      return afterI(tables, index, cps);
    case "Not_Before_Dot":
      return !beforeDot(tables, index, cps);
    default:
      return false;
  }
}

/** The applicable SpecialCasing mapping list for cp at index, or null:
 * the entries whose language is absent or the active language and whose
 * condition is absent or holds, most specific first. */
function selectSpecial(
  tables: CaseTables,
  cp: number,
  kind: "upper" | "lower" | "title",
  index: number,
  cps: readonly number[],
  lang: string | null,
): number[] | null {
  const list = tables.special.get(cp);
  if (!list || list.length === 0) return null;
  for (const entry of list) {
    if (entry.language && entry.language !== lang) continue;
    if (entry.condition && !conditionHolds(tables, entry.condition, index, cps)) continue;
    return entry[kind];
  }
  return null;
}

/** The mapping of one code point in context: the applicable SpecialCasing
 * entry (language- and condition-specific entries first), else the simple
 * mapping (title falling back to upper), else the code point itself. */
function mapCp(
  tables: CaseTables,
  cp: number,
  kind: "upper" | "lower" | "title",
  index: number,
  cps: readonly number[],
  lang: string | null,
): number[] {
  const entry = selectSpecial(tables, cp, kind, index, cps, lang);
  if (entry !== null) return entry;
  let mapped: number | undefined;
  if (kind === "upper") mapped = tables.simpleUpper.get(cp);
  else if (kind === "lower") mapped = tables.simpleLower.get(cp);
  else mapped = tables.simpleTitle.get(cp) ?? tables.simpleUpper.get(cp);
  return mapped !== undefined ? [mapped] : [cp];
}

function mapCps(
  tables: CaseTables,
  cps: readonly number[],
  kind: "upper" | "lower",
  lang: string | null,
): number[] {
  const out: number[] = [];
  for (let index = 0; index < cps.length; index += 1) {
    const mapped = mapCp(tables, cps[index], kind, index, cps, lang);
    for (const cp of mapped) out.push(cp);
  }
  return out;
}

/** Titlecasing: per word (the engine's UAX #29 word boundaries), the
 * first cased code point takes its title mapping (special, else simple
 * title, else simple upper) and every other code point in the word its
 * lower mapping; context conditions read the original text. */
function titleCps(
  tables: CaseTables,
  cps: readonly number[],
  source: string,
  lang: string | null,
): number[] {
  const out: number[] = [];
  const bounds = wordBoundaries(source);
  for (let i = 0; i + 1 < bounds.length; i += 1) {
    const start = bounds[i];
    const stop = bounds[i + 1];
    let first = -1;
    for (let index = start; index < stop; index += 1) {
      if (first < 0 && inRanges(tables.cased, cps[index])) {
        first = index;
        break;
      }
    }
    for (let index = start; index < stop; index += 1) {
      const kind = index === first ? "title" : "lower";
      const mapped = mapCp(tables, cps[index], kind, index, cps, lang);
      for (const cp of mapped) out.push(cp);
    }
  }
  return out;
}

/** Full case folding (CaseFolding.txt C + F); the Turkic (T) entries
 * override for tr/az. */
function foldCps(tables: CaseTables, cps: readonly number[], lang: string | null): number[] {
  const turkic = lang !== null && TURKIC.includes(lang);
  const out: number[] = [];
  for (const cp of cps) {
    const mapped = (turkic ? tables.foldTurkic.get(cp) : undefined) ?? tables.fold.get(cp);
    if (mapped) for (const m of mapped) out.push(m);
    else out.push(cp);
  }
  return out;
}

/** `caseMap(text, locale, kind)` — the Unicode 18.0.0 full case mapping
 * of text: kind is `"upper"`, `"lower"`, `"title"` or `"fold"`; the
 * language subtag of locale selects the language-specific special-casing
 * entries (`tr`, `az`, `lt`), `null` is the root mappings. An unknown
 * kind throws RangeError (the reference's ArgumentError). Reads the
 * sealed casing.json and unicode-properties.json artifacts (CldrError
 * without the package). */
export function caseMap(
  text: string,
  locale: string | null = null,
  kind: CaseMapType | string = "upper",
): string {
  const type = normalizeType(kind);
  const source = text == null ? "" : String(text);
  const cps = codePoints(source);
  if (cps.length === 0) return "";
  const tables = caseTables();
  const lang = languageOf(locale);
  const out =
    type === "fold"
      ? foldCps(tables, cps, lang)
      : type === "title"
        ? titleCps(tables, cps, source, lang)
        : mapCps(tables, cps, type, lang);
  return fromCodePoints(out);
}
