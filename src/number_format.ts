/**
 * The exact-decimal number formatter shared by the MessageFormat 2
 * functions (`:number` `:integer` `:percent` `:currency`) and the
 * Fluent `NUMBER` builtin (rhoella/rhoella#441): the port of the Ruby
 * reference `reference/ruby/rhoella/number_format.rb` — the decimal
 * arithmetic, the rounding modes, the CLDR symbol/pattern/grouping
 * machinery and the Fluent Intl.NumberFormat option subset (notation
 * standard/scientific/engineering/compact, compactDisplay, signDisplay,
 * style decimal/percent/currency/unit, currencyDisplay, unitDisplay,
 * significant digits, numberingSystem, useGrouping).
 */
import { Cldr, CldrError } from "./cldr.js";
import { FunctionError } from "./errors.js";
import {
  compactDecimalFormats,
  compactDecimalPattern,
  currencyFraction,
  currencyName,
  currencyPattern,
  currencySymbol,
  numberFormat,
  numberPatterns,
  numberSymbols,
  numberSymbolsFor,
  numberingSystem,
  pluralCategory,
  unitPattern,
} from "./index.js";

// ---- the decimal arithmetic -------------------------------------------------

/** An exact decimal: sign × digits × 10^exp; digits MSB-first, no
 * leading/trailing zeros (zero = empty). */
export interface Dec {
  neg: boolean;
  digits: number[];
  exp: number;
}

export function decZero(): Dec {
  return { neg: false, digits: [], exp: 0 };
}

function digitsToString(digits: number[]): string {
  return digits.join("");
}

function trimLeading(digits: number[]): number[] {
  let i = 0;
  while (i < digits.length && digits[i] === 0) i += 1;
  return digits.slice(i);
}

function cmpDigits(a: number[], b: number[]): number {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

function addDigits(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let carry = 0;
  let i = a.length - 1;
  let j = b.length - 1;
  while (i >= 0 || j >= 0 || carry > 0) {
    const da = i >= 0 ? a[i] : 0;
    const db = j >= 0 ? b[j] : 0;
    const sum = da + db + carry;
    out.push(sum % 10);
    carry = Math.floor(sum / 10);
    i -= 1;
    j -= 1;
  }
  out.reverse();
  return out;
}

function subDigits(a: number[], b: number[]): number[] {
  const out: number[] = [];
  let borrow = 0;
  let i = a.length - 1;
  let j = b.length - 1;
  while (i >= 0) {
    const db = j >= 0 ? b[j] : 0;
    let d = a[i] - db - borrow;
    if (d < 0) {
      d += 10;
      borrow = 1;
    } else {
      borrow = 0;
    }
    out.push(d);
    i -= 1;
    j -= 1;
  }
  out.reverse();
  return out;
}

function incDigits(digits: number[]): number[] {
  return addDigits(digits, [1]);
}

// The number functions' supported range (rhoella/rhoella#444): the plain
// expansion is bounded — see decParse.
const MAX_PLAIN_DIGITS = 1000;
const MAX_SCALE = 1000;

export function decParse(text: string): Dec | null {
  let i = 0;
  let neg = false;
  if (text[i] === "-") {
    neg = true;
    i += 1;
  }
  const intStart = i;
  while (i < text.length && text[i] >= "0" && text[i] <= "9") i += 1;
  const int = text.slice(intStart, i);
  if (int.length === 0 || (int.length > 1 && int.startsWith("0"))) return null;
  let frac = "";
  if (text[i] === ".") {
    const fs = i + 1;
    let j = fs;
    while (j < text.length && text[j] >= "0" && text[j] <= "9") j += 1;
    if (j === fs) return null;
    frac = text.slice(fs, j);
    i = j;
  }
  let exp = 0;
  if (text[i] === "e" || text[i] === "E") {
    const es = i + 1;
    let j = es;
    if (text[j] === "+" || text[j] === "-") j += 1;
    const ds = j;
    while (j < text.length && text[j] >= "0" && text[j] <= "9") j += 1;
    if (j === ds) return null;
    exp = parseInt(text.slice(es, j), 10);
    if (!Number.isFinite(exp)) return null;
    i = j;
  }
  if (i !== text.length) return null;
  let digits: number[] = (int + frac).split("").map((c) => c.charCodeAt(0) - 48);
  let e = exp - frac.length;
  const lead = digits.findIndex((d) => d !== 0);
  if (lead === -1) return decZero();
  digits = digits.slice(lead);
  while (digits.length > 0 && digits[digits.length - 1] === 0) {
    digits.pop();
    e += 1;
  }
  // The number functions' supported range (rhoella/rhoella#444): the
  // plain expansion is bounded — at most 1,000 integer digits and a
  // scale of 1,000. Beyond it the operand is not a numeric value (the
  // bad-operand fallback path) instead of an unbounded expansion: a
  // literal like 22200846463E11031248 would otherwise materialise 11
  // million digits and hang the formatter.
  if (e < -MAX_SCALE || digits.length + e > MAX_PLAIN_DIGITS) return null;
  return { neg, digits, exp: e };
}

export function decFromNumber(value: number): Dec {
  if (!Number.isFinite(value)) return decZero();
  return decParse(String(value)) ?? decZero();
}

function decIsZero(d: Dec): boolean {
  return d.digits.length === 0;
}

export function decIsNegative(d: Dec): boolean {
  return d.neg && d.digits.length > 0;
}

export function decIsInteger(d: Dec): boolean {
  return d.digits.length === 0 || d.exp >= 0;
}

function decAbs(d: Dec): Dec {
  return { neg: false, digits: d.digits, exp: d.exp };
}

export function decNegated(d: Dec): Dec {
  if (d.digits.length === 0) return d;
  return { neg: !d.neg, digits: d.digits, exp: d.exp };
}

export function decMulPow10(d: Dec, k: number): Dec {
  if (d.digits.length === 0) return d;
  return { neg: d.neg, digits: d.digits, exp: d.exp + k };
}

export function decToInt(d: Dec): number | null {
  if (d.digits.length === 0) return 0;
  if (d.exp < 0) return null;
  const value = Number(digitsToString(d.digits) + "0".repeat(d.exp));
  if (!Number.isSafeInteger(value)) return null;
  return d.neg ? -value : value;
}

export function decAdd(a: Dec, b: Dec): Dec {
  if (a.digits.length === 0) return b;
  if (b.digits.length === 0) return a;
  const e = Math.min(a.exp, b.exp);
  const da = a.digits.concat(new Array<number>(a.exp - e).fill(0));
  const db = b.digits.concat(new Array<number>(b.exp - e).fill(0));
  let digits: number[];
  let neg: boolean;
  if (a.neg === b.neg) {
    digits = addDigits(da, db);
    neg = a.neg;
  } else {
    const cmp = cmpDigits(da, db);
    if (cmp === 0) return decZero();
    if (cmp > 0) {
      digits = subDigits(da, db);
      neg = a.neg;
    } else {
      digits = subDigits(db, da);
      neg = b.neg;
    }
  }
  const lead = digits.findIndex((d) => d !== 0);
  if (lead === -1) return decZero();
  digits = digits.slice(lead);
  let exp = e;
  while (digits.length > 0 && digits[digits.length - 1] === 0) {
    digits.pop();
    exp += 1;
  }
  return { neg, digits, exp };
}

function decIntFrac(d: Dec): [string, string] {
  if (d.digits.length === 0) return ["0", ""];
  const ds = digitsToString(d.digits);
  const pp = d.digits.length + d.exp;
  if (pp <= 0) return ["0", "0".repeat(-pp) + ds];
  if (pp >= ds.length) return [ds + "0".repeat(pp - ds.length), ""];
  return [ds.slice(0, pp), ds.slice(pp)];
}

export function decPlainString(d: Dec): string {
  if (d.digits.length === 0) return "0";
  const [intS, fracS] = decIntFrac(d);
  let out = d.neg ? "-" : "";
  out += intS;
  if (fracS.length > 0) out += `.${fracS}`;
  return out;
}

// ---- the number options and formatter ---------------------------------------

type Style = "decimal" | "percent" | "currency";
export type SignDisplay = "auto" | "always" | "exceptZero" | "negative" | "never";
export type UseGrouping = "auto" | "always" | "never" | "min2";
type TrailingZero = "auto" | "stripIfInteger";
type RoundingPriority = "auto" | "morePrecision" | "lessPrecision";
export type RoundMode = "ceil" | "floor" | "expand" | "trunc" | "halfCeil" | "halfFloor" | "halfExpand" | "halfTrunc" | "halfEven";
type CurrencySign = "standard" | "accounting";
export type CurrencyDisplay = "symbol" | "narrowSymbol" | "name" | "code" | "never";
export type SelectMode = "plural" | "ordinal" | "exact";

export interface NumOpts {
  style?: Style;
  signDisplay?: SignDisplay;
  useGrouping?: UseGrouping;
  minimumIntegerDigits?: number;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
  minimumSignificantDigits?: number;
  maximumSignificantDigits?: number;
  trailingZeroDisplay?: TrailingZero;
  roundingPriority?: RoundingPriority;
  roundingIncrement?: number;
  roundingMode?: RoundMode;
  currencySign?: CurrencySign;
  currencyDisplay?: CurrencyDisplay;
  currency?: string;
}

export function cloneNumOpts(o: NumOpts): NumOpts {
  return { ...o };
}

interface LocaleData {
  decimal: string;
  group: string;
  plus: string;
  minus: string;
  percent: string;
  decimalPattern: string;
  percentPattern: string;
  currencyPattern: string;
  groupSize: number;
  minGrouping: number;
  locale: string;
  digits?: string | null;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function strField(obj: Record<string, unknown> | null, key: string): string | null {
  if (obj === null) return null;
  const v = obj[key];
  return typeof v === "string" ? v : null;
}

function localeData(locale: string): LocaleData {
  const data: LocaleData = {
    decimal: ".",
    group: ",",
    plus: "+",
    minus: "-",
    percent: "%",
    decimalPattern: "#,##0.###",
    percentPattern: "#,##0%",
    currencyPattern: "¤#,##0.00",
    groupSize: 3,
    minGrouping: 1,
    locale,
  };
  let record: Record<string, unknown> | null = null;
  try {
    record = asRecord(numberFormat(locale));
  } catch {
    record = null;
  }
  if (record === null) {
    try {
      record = asRecord(numberFormat("en-US"));
    } catch {
      record = null;
    }
  }
  if (record === null) return data;
  const symbols = asRecord(record["symbols"]);
  data.decimal = strField(symbols, "decimal") ?? data.decimal;
  data.group = strField(symbols, "group") ?? data.group;
  data.plus = strField(symbols, "plusSign") ?? data.plus;
  data.minus = strField(symbols, "minusSign") ?? data.minus;
  data.percent = strField(symbols, "percentSign") ?? data.percent;
  const patterns = asRecord(record["patterns"]);
  data.decimalPattern = strField(patterns, "decimal") ?? data.decimalPattern;
  data.percentPattern = strField(patterns, "percent") ?? data.percentPattern;
  data.currencyPattern = strField(patterns, "currency") ?? data.currencyPattern;
  const grouping = asRecord(record["grouping"]);
  const primary = grouping !== null ? grouping["primary"] : undefined;
  if (typeof primary === "number") data.groupSize = primary;
  const minimum = record["minimum_grouping_digits"];
  if (typeof minimum === "number" && minimum > 0) data.minGrouping = minimum;
  return data;
}

// ---- exact rational rounding (the Ruby reference's Rational math) --------
//
// The Ruby engine rounds exact Rationals (mag × 10^k); every value the
// formatter handles is decimal-derived, so the port carries a magnitude
// as n × 10^e (BigInt, exact — no Float artifacts) and rounds through
// the integer fraction P/Q.

interface Mag {
  n: bigint;
  e: number;
}

function magFromDec(d: Dec): Mag {
  return { n: d.digits.length === 0 ? 0n : BigInt(d.digits.join("")), e: d.exp };
}

function magFromDigits(intStr: string, fracStr: string): Mag {
  return { n: BigInt((intStr === "" ? "0" : intStr) + fracStr), e: -fracStr.length };
}

function magShift(m: Mag, k: number): Mag {
  return { n: m.n, e: m.e + k };
}

/** The decimal exponent of a non-zero magnitude (floor(log10)). */
function exponentOf(m: Mag): number {
  return m.n.toString().length - 1 + m.e;
}

/** Compare a magnitude with a non-negative integer BigInt. */
function magCompareInt(m: Mag, value: bigint): number {
  if (m.e >= 0) {
    const scaled = m.n * 10n ** BigInt(m.e);
    return scaled < value ? -1 : scaled > value ? 1 : 0;
  }
  const rhs = value * 10n ** BigInt(-m.e);
  return m.n < rhs ? -1 : m.n > rhs ? 1 : 0;
}

function magToPQ(m: Mag): [bigint, bigint] {
  return m.e >= 0 ? [m.n * 10n ** BigInt(m.e), 1n] : [m.n, 10n ** BigInt(-m.e)];
}

/** Round the non-negative rational P/Q to an integer; `negative` is the
 * sign of the original value (ceil/floor and the half-ceil/half-floor
 * modes care). */
function roundRational(p: bigint, q: bigint, mode: RoundMode, negative: boolean): bigint {
  const fl = p / q;
  const rem = p % q;
  if (rem === 0n) return fl;
  switch (mode) {
    case "trunc":
      return fl;
    case "expand":
      return fl + 1n;
    case "ceil":
      return negative ? fl : fl + 1n;
    case "floor":
      return negative ? fl + 1n : fl;
    default: {
      const twice = rem * 2n;
      if (twice < q) return fl;
      if (twice > q) return fl + 1n;
      switch (mode) {
        case "halfTrunc":
          return fl;
        case "halfEven":
          return fl % 2n === 0n ? fl : fl + 1n;
        case "halfCeil":
          return negative ? fl : fl + 1n;
        case "halfFloor":
          return negative ? fl + 1n : fl;
        default:
          return fl + 1n;
      }
    }
  }
}

function roundToIncrement(x: Mag, inc: number, mode: RoundMode, negative: boolean): bigint {
  const [p, q] = magToPQ(x);
  if (inc === 1) return roundRational(p, q, mode, negative);
  return roundRational(p, q * BigInt(inc), mode, negative) * BigInt(inc);
}

function roundFraction(
  mag: Mag,
  maxFrac: number,
  minFrac: number,
  mode: RoundMode,
  negative: boolean,
  increment: number | undefined,
): [string, string] {
  const inc = increment ?? 1;
  const scale = 10n ** BigInt(maxFrac);
  const n = roundToIncrement({ n: mag.n, e: mag.e + maxFrac }, inc, mode, negative);
  const intStr = (n / scale).toString();
  let fracStr = maxFrac === 0 ? "" : (n % scale).toString().padStart(maxFrac, "0");
  fracStr = fracStr.replace(/0+$/, "");
  if (fracStr.length < minFrac) fracStr = fracStr.padEnd(minFrac, "0");
  return [intStr, fracStr];
}

/** Round to at most max_sig significant digits, keeping at least
 * min_sig (trailing zeros beyond min_sig are dropped — Intl's default
 * significant-digit display: 1.5 with min 3 max 21 → "1.50"; 123456
 * with max 2 → "120,000"). A zero magnitude keeps min_sig digits
 * ("0.00" for min 3). */
function roundSignificant(mag: Mag, maxSig: number, minSig: number, mode: RoundMode, negative: boolean): [string, string] {
  if (mag.n === 0n) return ["0", "0".repeat(Math.max(0, minSig - 1))];
  let e = exponentOf(mag);
  const scaled = magShift(mag, maxSig - 1 - e);
  const [p, q] = magToPQ(scaled);
  let n = roundRational(p, q, mode, negative);
  const limit = 10n ** BigInt(maxSig);
  if (n >= limit) {
    n /= 10n;
    e += 1;
  }
  const digits = n.toString();
  let trimmed = digits.replace(/0+$/, "");
  if (trimmed === "") trimmed = "0";
  if (trimmed.length < minSig && minSig <= digits.length) trimmed = digits.slice(0, minSig);
  const d = trimmed;
  const exp10 = e - (d.length - 1);
  if (exp10 >= 0) return [d + "0".repeat(exp10), ""];
  if (-exp10 >= d.length) return ["0", "0".repeat(-exp10 - d.length) + d];
  return [d.slice(0, d.length + exp10), d.slice(d.length + exp10)];
}

function precisionOf(d: [string, string]): number {
  return (d[0] + d[1]).replace(/^0+/, "").replace(/0+$/, "").length;
}

function defaultFractionDigits(style: Style): [number, number] {
  switch (style) {
    case "percent":
      return [0, 0];
    case "currency":
      return [2, 2];
    default:
      return [0, 3];
  }
}

function digitsFor(mag: Mag, options: NumOpts, style: Style, negative: boolean): [string, string] {
  const mode: RoundMode = options.roundingMode ?? "halfExpand";
  const priority: RoundingPriority = options.roundingPriority ?? "auto";
  const [defaultMin, defaultMax] = defaultFractionDigits(style);
  const fractionDigits = (): [string, string] => {
    const lo = options.minimumFractionDigits ?? defaultMin;
    let hi = options.maximumFractionDigits ?? defaultMax;
    if (hi < lo) hi = lo;
    return roundFraction(mag, hi, lo, mode, negative, options.roundingIncrement);
  };
  const significantDigits = (): [string, string] =>
    roundSignificant(mag, options.maximumSignificantDigits ?? 21, options.minimumSignificantDigits ?? 1, mode, negative);
  const hasSd = options.minimumSignificantDigits !== undefined || options.maximumSignificantDigits !== undefined;
  if (priority === "auto") return hasSd ? significantDigits() : fractionDigits();
  const sd = significantDigits();
  const fd = fractionDigits();
  const sdMore = precisionOf(sd) >= precisionOf(fd);
  if (priority === "morePrecision") return sdMore ? sd : fd;
  return sdMore ? fd : sd;
}

export function plainDigits(value: Dec, options: NumOpts, _locale: string): [string, string] {
  // `value` is the display value (for :percent already multiplied by 100).
  const style: Style = options.style ?? "decimal";
  const mag = magFromDec(decAbs(value));
  const [intStr, fracStr] = digitsFor(mag, options, style, decIsNegative(value));
  return [intStr === "" ? "0" : intStr, fracStr];
}

export function roundValue(value: Dec, options: NumOpts, locale: string): Dec {
  const [intStr, fracStr] = plainDigits(value, options, locale);
  const text = fracStr === "" ? intStr : `${intStr}.${fracStr}`;
  const parsed = decParse(text) ?? decZero();
  return decIsNegative(value) ? decNegated(parsed) : parsed;
}

export function currencyDigits(code: string): number {
  try {
    const record = asRecord(currencyFraction(code));
    const digits = record !== null ? record["digits"] : undefined;
    return typeof digits === "number" ? Math.max(0, digits) : 2;
  } catch {
    return 2;
  }
}

function currencyMarker(options: NumOpts, data: LocaleData): string {
  const code = options.currency ?? "";
  const display = options.currencyDisplay ?? "symbol";
  if (display === "never") return "";
  if (display === "code") return code;
  if (display === "name") {
    try {
      return currencyName(code, data.locale) ?? code;
    } catch {
      return code;
    }
  }
  try {
    return currencySymbol(code, data.locale, display === "narrowSymbol" ? "narrow" : "standard") ?? code;
  } catch {
    return code;
  }
}

function expandPattern(sub: string, style: Style, options: NumOpts, data: LocaleData): [string, string] {
  const first = sub.search(/[0#.,]/);
  const last = sub.length - 1 - [...sub].reverse().join("").search(/[#0.,]/);
  if (first === -1 || last < first) return ["", ""];
  let prefix = sub.slice(0, first);
  let suffix = sub.slice(last + 1);
  if (style === "percent") {
    prefix = prefix.replaceAll("%", data.percent);
    suffix = suffix.replaceAll("%", data.percent);
  } else if (style === "currency") {
    const marker = currencyMarker(options, data);
    prefix = prefix.replaceAll("¤", marker);
    suffix = suffix.replaceAll("¤", marker);
  }
  return [prefix, suffix];
}

function patternFor(style: Style, options: NumOpts, data: LocaleData): [[string, string], [string, string] | null] {
  const pat = style === "percent" ? data.percentPattern : style === "currency" ? data.currencyPattern : data.decimalPattern;
  const idx = pat.indexOf(";");
  const pos = expandPattern(idx === -1 ? pat : pat.slice(0, idx), style, options, data);
  const neg = idx === -1 ? null : expandPattern(pat.slice(idx + 1), style, options, data);
  return [pos, neg];
}

function groupChunks(intStr: string, options: NumOpts, data: LocaleData): string[] {
  const ug = options.useGrouping ?? "auto";
  if (ug === "never") return [intStr];
  const minGroup = ug === "always" ? 1 : ug === "min2" ? 2 : data.minGrouping;
  const size = data.groupSize;
  if (size <= 0 || intStr.length < size + minGroup) return [intStr];
  const chunks: string[] = [];
  let end = intStr.length;
  while (end > 0) {
    const start = Math.max(end - size, 0);
    chunks.unshift(intStr.slice(start, end));
    end = start;
  }
  return chunks;
}

function signFor(negative: boolean, zero: boolean, options: NumOpts): "minus" | "plus" | null {
  switch (options.signDisplay ?? "auto") {
    case "always":
      return negative ? "minus" : "plus";
    case "exceptZero":
      return negative ? "minus" : zero ? null : "plus";
    case "never":
      return null;
    default:
      return negative ? "minus" : null;
  }
}

type Piece = [string, string];

function appendBody(pieces: Piece[], intStr: string, fracStr: string, data: LocaleData, options: NumOpts): void {
  const chunks = groupChunks(intStr, options, data);
  chunks.forEach((chunk, i) => {
    if (i > 0) pieces.push(["group", data.group]);
    pieces.push(["integer", mapDigits(chunk, data)]);
  });
  if (fracStr.length > 0) {
    pieces.push(["decimal", data.decimal]);
    pieces.push(["fraction", mapDigits(fracStr, data)]);
  }
}

function buildPieces(value: Dec, options: NumOpts, locale: string): Piece[] {
  const data = localeData(locale);
  const style: Style = options.style ?? "decimal";
  const v = style === "percent" ? decMulPow10(value, 2) : value;
  const negative = decIsNegative(v);
  const mag = magFromDec(decAbs(v));
  let [intStr, fracStr] = digitsFor(mag, options, style, negative);
  const minInt = options.minimumIntegerDigits ?? 1;
  if (intStr.length < minInt) intStr = "0".repeat(minInt - intStr.length) + intStr;
  if (options.trailingZeroDisplay === "stripIfInteger" && /^0*$/.test(fracStr)) fracStr = "";
  const zero = /^0*$/.test(intStr) && /^0*$/.test(fracStr);
  const sign = signFor(negative, zero, options);
  const [pos, neg] = patternFor(style, options, data);
  const accounting = style === "currency" && options.currencySign === "accounting";
  const pieces: Piece[] = [];
  if (accounting && negative) {
    pieces.push(["literal", "("]);
    if (pos[0] !== "") pieces.push(["literal", pos[0]]);
    appendBody(pieces, intStr, fracStr, data, options);
    if (pos[1] !== "") pieces.push(["literal", pos[1]]);
    pieces.push(["literal", ")"]);
    return pieces;
  }
  if (negative && sign === "minus" && neg !== null) {
    if (neg[0] !== "") pieces.push(["literal", neg[0]]);
    appendBody(pieces, intStr, fracStr, data, options);
    if (neg[1] !== "") pieces.push(["literal", neg[1]]);
    return pieces;
  }
  if (pos[0] !== "") pieces.push(["literal", pos[0]]);
  if (sign === "minus") pieces.push(["minusSign", data.minus]);
  if (sign === "plus") pieces.push(["plusSign", data.plus]);
  appendBody(pieces, intStr, fracStr, data, options);
  if (pos[1] !== "") pieces.push(["literal", pos[1]]);
  return pieces;
}

export function formatNumber(value: Dec, options: NumOpts, locale: string): string {
  return buildPieces(value, options, locale)
    .map((p) => p[1])
    .join("");
}

export function numberParts(value: Dec, options: NumOpts, locale: string): Record<string, unknown>[] {
  return buildPieces(value, options, locale).map(([type, v]) => ({ type, value: v }));
}

// ---- the Fluent NUMBER pipeline (rhoella/rhoella#441) ---------------------
//
// The engine behind the registered Fluent NUMBER() builtin: the
// Intl.NumberFormat option subset Fluent carries (notation / compact /
// signDisplay / style + currency / percent / unit / significant digits
// / numberingSystem) over the sealed CLDR data. It shares the rounding,
// grouping and pattern machinery above; the differences are deliberate
// and documented in docs/number-format.md:
//
//   * sign placement — the sign precedes the style prefix ("-$1.00",
//     Intl-shaped) unless the locale's currency pattern carries a
//     negative subpattern, which supplies its own sign literals
//     ("CHF-1'234.50" from de-CH's "¤-#,##0.00");
//   * compact default rounding — 2 significant digits (Intl's compact
//     default) when no fraction/significant option is given;
//   * currency defaults — the currency's minor-unit digits
//     (currency-fractions.json; 2 when the table does not list it);
//   * currency `currencyDisplay: "name"` — the pluralized CLDR
//     currency pattern chosen by the rounded number's plural category;
//   * loud package lookups — an unknown currency or unit raises
//     CldrError (no English fallback, the units/currencies law).

export type FluentNotation = "standard" | "scientific" | "engineering" | "compact";
export type FluentCompactDisplay = "short" | "long";
export type FluentUnitDisplay = "short" | "long" | "narrow";

/** The validated Fluent NUMBER options: the NumOpts shape the shared
 * formatter consumes plus the Fluent-only notation/unit/numbering
 * fields. `style: "unit"` formats the number core as decimal and wraps
 * it in the unit pattern; the pattern style travels separately. */
export interface FluentNumberOptions extends NumOpts {
  /** The requested style ("unit" formats the decimal core and fills
   * the unit pattern; `style` then carries "decimal" for the shared
   * helpers). */
  fluentStyle?: "decimal" | "percent" | "currency" | "unit";
  notation?: FluentNotation;
  compactDisplay?: FluentCompactDisplay;
  unit?: string;
  unitDisplay?: FluentUnitDisplay;
  numberingSystem?: string;
  locale?: string;
}

interface FluentData extends LocaleData {
  digits: string | null;
  scientificPattern: string;
}

/** A signed exact decimal: negative × (n × 10^e); a zero carries no
 * sign (the Fluent `-0` input travels as the negativeZero flag). */
export interface FluentOperand {
  n: bigint;
  e: number;
  negative: boolean;
}

interface Core {
  int: string;
  frac: string;
  negative: boolean;
  zero: boolean;
  prefix: string;
  suffix: string;
}

const STATIC_EN_DATA: FluentData = {
  decimal: ".",
  group: ",",
  plus: "+",
  minus: "-",
  percent: "%",
  decimalPattern: "#,##0.###",
  percentPattern: "#,##0%",
  currencyPattern: "¤#,##0.00",
  groupSize: 3,
  minGrouping: 1,
  locale: "en-US",
  digits: null,
  scientificPattern: "#E0",
};

/** The decimal pattern's primary group size ("#,##0.###" → 3; no
 * separator → 0, never grouped). */
function primaryGroupSize(pattern: string): number {
  const intPart = String(pattern ?? "").split(".")[0];
  const tail = intPart.split(",").pop() ?? "";
  return tail.length;
}

/** Map ASCII digits to a numbering system's digit table (the ten
 * characters of numbering-systems.json "digits"); a no-op when the
 * data carries none (the latn default). */
function mapDigits(text: string, data: { digits?: string | null }): string {
  const digits = data.digits;
  if (!digits || digits.length !== 10) return text;
  return text.replace(/[0-9]/g, (ch) => digits[ch.charCodeAt(0) - 48]);
}

/** The formatting data for a NUMBER call: the static en-US defaults
 * when no option needs the sealed package (the rhoella-cldr#1 law:
 * without `locale:` the package is never touched), otherwise the
 * package's number-symbol record (the numbering system's record when
 * numberingSystem is named, with its digit table) plus the locale's
 * scientific pattern. A locale the package lacks raises CldrError. */
export function fluentNumberData(locale: string | undefined, options: FluentNumberOptions): FluentData {
  const fluentStyle = options.fluentStyle ?? options.style ?? "decimal";
  const needsPackage =
    locale !== undefined ||
    fluentStyle === "currency" ||
    fluentStyle === "unit" ||
    options.notation === "compact" ||
    options.numberingSystem !== undefined;
  if (!needsPackage) return STATIC_EN_DATA;

  const loc = locale ?? "en-US";
  let base: Record<string, unknown> | null = null;
  if (locale !== undefined) {
    base = numberSymbols(locale);
    if (base === null) {
      throw new CldrError(
        `no baked number symbols for locale ${JSON.stringify(locale)} ` +
          `(package carries: ${Cldr.locales().join(", ")})`,
      );
    }
  }
  let digits: string | null = null;
  let record: Record<string, unknown> | null;
  if (options.numberingSystem !== undefined) {
    const ns = String(options.numberingSystem);
    const system = numberingSystem(ns);
    if (!system || system["type"] !== "numeric" || !system["digits"]) {
      throw new FunctionError(
        `NUMBER numberingSystem ${JSON.stringify(ns)} is not a numeric numbering system the package carries`,
      );
    }
    record = numberSymbolsFor(loc, ns) ?? base ?? numberSymbols("en-US");
    digits = String(system["digits"]);
  } else {
    record = base ?? numberSymbols("en-US");
  }
  const symbols = asRecord(record?.["symbols"]) ?? {};
  const decimalPattern = String(record?.["decimal_pattern"] ?? "#,##0.###");
  const minGrouping = Number(record?.["minimum_grouping_digits"] ?? 0);
  const patterns = asRecord(numberPatterns(loc));
  return {
    decimal: String(symbols["decimal"] ?? "."),
    group: String(symbols["group"] ?? ","),
    plus: String(symbols["plusSign"] ?? "+"),
    minus: String(symbols["minusSign"] ?? "-"),
    percent: String(symbols["percentSign"] ?? "%"),
    decimalPattern,
    percentPattern: String(record?.["percent_pattern"] ?? "#,##0%"),
    currencyPattern: String(record?.["currency_pattern"] ?? "¤#,##0.00"),
    groupSize: primaryGroupSize(decimalPattern),
    minGrouping: minGrouping > 0 ? minGrouping : 1,
    locale: loc,
    digits,
    scientificPattern: String(patterns?.["scientific_pattern"] ?? "#E0"),
  };
}

/** Format a Fluent NUMBER value (rhoella/rhoella#441). */
export function fluentFormat(
  value: FluentOperand,
  optionsIn: FluentNumberOptions,
  data: FluentData,
  negativeZero = false,
): string {
  const explicitRounding = !(
    optionsIn.minimumFractionDigits === undefined &&
    optionsIn.maximumFractionDigits === undefined &&
    optionsIn.minimumSignificantDigits === undefined &&
    optionsIn.maximumSignificantDigits === undefined
  );
  const options = fluentEffectiveOptions(optionsIn);
  const style: "decimal" | "percent" | "currency" | "unit" = options.fluentStyle ?? options.style ?? "decimal";
  const v: FluentOperand =
    style === "percent" ? { n: value.n, e: value.e + 2, negative: value.negative } : value;
  const notation: FluentNotation = options.notation ?? "standard";
  let core: Core;
  switch (notation) {
    case "scientific":
    case "engineering":
      core = fluentScientificCore(v, options, data, notation, negativeZero);
      break;
    case "compact":
      core = fluentCompactCore(v, options, data, negativeZero, explicitRounding);
      break;
    default:
      core = fluentDecimalCore(v, options, data, negativeZero);
  }
  if (style === "unit") return fluentUnitFormat(core, options, data);
  return assembleCore(core, options, data, style);
}

/** Fill the style's default fraction digits unless significant-digit
 * options are present (significant digits take precedence, Intl's
 * roundingPriority "auto"). */
function fluentEffectiveOptions(options: FluentNumberOptions): FluentNumberOptions {
  if (options.minimumSignificantDigits !== undefined || options.maximumSignificantDigits !== undefined) {
    return options;
  }
  const o = { ...options };
  let lo: number;
  let hi: number;
  const fluentStyle = o.fluentStyle ?? o.style ?? "decimal";
  if (fluentStyle === "currency") {
    const digits = currencyDigits(o.currency ?? "");
    lo = o.minimumFractionDigits ?? digits;
    hi = o.maximumFractionDigits ?? digits;
  } else {
    lo = o.minimumFractionDigits ?? 0;
    hi = o.maximumFractionDigits ?? (fluentStyle === "percent" ? 0 : 3);
  }
  if (hi < lo) hi = lo;
  o.minimumFractionDigits = lo;
  o.maximumFractionDigits = hi;
  return o;
}

function fluentDecimalCore(v: FluentOperand, options: FluentNumberOptions, _data: FluentData, negativeZero: boolean): Core {
  const negative = v.negative || (v.n === 0n && negativeZero);
  const mag: Mag = { n: v.n, e: v.e };
  let [intStr, fracStr] = digitsFor(mag, options, "decimal", negative);
  const minInt = options.minimumIntegerDigits ?? 1;
  if (intStr.length < minInt) intStr = "0".repeat(minInt - intStr.length) + intStr;
  const zero = /^0+$/.test(intStr) && /^0*$/.test(fracStr);
  return { int: intStr, frac: fracStr, negative, zero, prefix: "", suffix: "" };
}

function fluentScientificCore(
  v: FluentOperand,
  options: FluentNumberOptions,
  data: FluentData,
  notation: "scientific" | "engineering",
  negativeZero: boolean,
): Core {
  const negative = v.negative || (v.n === 0n && negativeZero);
  const mag: Mag = { n: v.n, e: v.e };
  let exp = 0;
  let intStr: string;
  let fracStr: string;
  if (mag.n !== 0n) {
    const e = exponentOf(mag);
    exp = notation === "engineering" ? Math.floor(e / 3) * 3 : e;
    let mant = magShift(mag, -exp);
    [intStr, fracStr] = digitsFor(mant, options, "decimal", negative);
    const limit = notation === "engineering" ? 1000n : 10n;
    const step = notation === "engineering" ? 3 : 1;
    for (let i = 0; i < 8; i += 1) {
      const rounded = magFromDigits(intStr, fracStr);
      if (magCompareInt(rounded, limit) < 0) break;
      exp += step;
      mant = magShift(mag, -exp);
      [intStr, fracStr] = digitsFor(mant, options, "decimal", negative);
    }
  } else {
    [intStr, fracStr] = digitsFor(mag, options, "decimal", negative);
  }
  const [mantPrefix, mantSuffix, expText] = scientificAffixes(data, exp);
  const zero = /^0+$/.test(intStr) && /^0*$/.test(fracStr);
  return { int: intStr, frac: fracStr, negative, zero, prefix: mantPrefix, suffix: `${mantSuffix}${expText}` };
}

/** The scientific pattern from number-patterns.json: a mantissa
 * placeholder "#" and an exponent part after "E" (e.g. "#E0", or the
 * CLDR 49 bracket-wrapped "[#E0]" form, whose brackets are normalised
 * away; a pattern without "E" — lo's "#" — takes the root "#E0").
 * Returns [mantissa prefix, mantissa suffix, exponent component]. */
function scientificAffixes(data: FluentData, exp: number): [string, string, string] {
  let pattern = String(data.scientificPattern ?? "");
  if (pattern.length > 2 && pattern.startsWith("[") && pattern.endsWith("]")) {
    pattern = pattern.slice(1, -1);
  }
  if (!pattern.includes("E")) pattern = "#E0";
  const idx = pattern.indexOf("E");
  const mantPart = pattern.slice(0, idx);
  const expPart = pattern.slice(idx + 1);
  const hashIdx = mantPart.indexOf("#");
  const hash = hashIdx < 0 ? 0 : hashIdx;
  const mantPrefix = mantPart.slice(0, hash);
  const mantSuffix = mantPart.slice(hash + 1);
  const m = /^([^0]*)(0+)([\s\S]*)$/.exec(expPart);
  let expPrefix = m ? m[1] : expPart;
  const expZeros = m ? m[2].length : 1;
  const expSuffix = m ? m[3] : "";
  const plus = expPrefix.includes("+");
  expPrefix = expPrefix.replaceAll("+", "");
  const sign = exp < 0 ? data.minus : plus ? data.plus : "";
  const digits = mapDigits(String(Math.abs(exp)).padStart(expZeros, "0"), data);
  return [mantPrefix, mantSuffix, `E${expPrefix}${sign}${digits}${expSuffix}`];
}

/** Parse a CLDR compact decimal pattern: strip apostrophe quoting
 * ("0 Mio'.'" → "0 Mio."), then the run of zeros is the digit
 * placeholder with literal prefix/suffix around it. A pattern with no
 * zeros (fr long "mille") is a pure literal. */
function parseCompactPattern(pattern: string): { prefix: string; suffix: string; zeros: number } {
  let text = "";
  const s = String(pattern ?? "");
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'") {
      if (s[i + 1] === "'") {
        text += "'";
        i += 2;
      } else {
        const found = s.indexOf("'", i + 1);
        const j = found < 0 ? s.length : found;
        text += s.slice(i + 1, j);
        i = j + 1;
      }
    } else {
      text += ch;
      i += 1;
    }
  }
  const m = /^([^0]*)(0+)([\s\S]*)$/.exec(text);
  if (!m) return { prefix: text, suffix: "", zeros: 0 };
  return { prefix: m[1], suffix: m[3], zeros: m[2].length };
}

/** The "0"-only compact pattern means the locale does not abbreviate
 * at this magnitude (de short 1000..100000): the number formats in the
 * plain decimal style instead. */
function plainCompact(pattern: string): boolean {
  const parsed = parseCompactPattern(pattern);
  return parsed.zeros > 0 && parsed.prefix === "" && parsed.suffix === "";
}

function fluentCompactCore(
  v: FluentOperand,
  options: FluentNumberOptions,
  data: FluentData,
  negativeZero: boolean,
  explicitRounding: boolean,
): Core {
  const negative = v.negative || (v.n === 0n && negativeZero);
  const mag: Mag = { n: v.n, e: v.e };
  const locale = data.locale || "en-US";
  const compactStyle = String(options.compactDisplay ?? "short");
  let formats: Record<string, unknown> | null = null;
  try {
    formats = compactDecimalFormats(locale);
  } catch {
    formats = null;
  }
  const table = formats ? (asRecord(formats[compactStyle]) as Record<string, Record<string, string>> | null) : null;
  if (table === null || Object.keys(table).length === 0) {
    return fluentDecimalCore(v, options, data, negativeZero);
  }

  const cOpts: FluentNumberOptions = explicitRounding
    ? options
    : { ...options, minimumSignificantDigits: 1, maximumSignificantDigits: 2 };

  const [int0, frac0] = digitsFor(mag, cOpts, "decimal", negative);
  const rounded = magFromDigits(int0, frac0);
  if (rounded.n === 0n || magCompareInt(rounded, 1000n) < 0) {
    return fluentDecimalCore(v, cOpts, data, negativeZero);
  }

  const keys = Object.keys(table)
    .map((k) => Number.parseInt(k, 10))
    .filter((k) => Number.isFinite(k) && k > 0)
    .sort((a, b) => a - b);
  if (keys.length === 0) return fluentDecimalCore(v, cOpts, data, negativeZero);

  const exp = exponentOf(rounded);
  let key = keys.slice().reverse().find((k) => String(k).length - 1 <= exp) ?? keys[0];
  const maxKeyExp = String(keys[keys.length - 1]).length - 1;

  for (let guard = 0; guard < 64; guard += 1) {
    const other = compactDecimalPattern(locale, key, "other", compactStyle);
    if (other === null || plainCompact(other)) {
      return fluentDecimalCore(v, cOpts, data, negativeZero);
    }
    let parsed = parseCompactPattern(other);
    const d0 = parsed.zeros === 0 ? 1 : parsed.zeros;
    let keyExp = String(key).length - 1;
    let scaled = magShift(mag, -(keyExp - (d0 - 1)));
    let [intS, fracS] = digitsFor(scaled, cOpts, "decimal", negative);
    const scaledR = magFromDigits(intS, fracS);
    if (magCompareInt(scaledR, 10n ** BigInt(d0)) >= 0) {
      if (keyExp < maxKeyExp) {
        key = keys.find((k) => String(k).length - 1 > keyExp) ?? key * 10;
      } else {
        key *= 10;
      }
      continue;
    }
    const scaledStr = fracS === "" ? intS : `${intS}.${fracS}`;
    const entry = table[String(key)];
    const count =
      !negative && magCompareInt(scaledR, 1n) === 0 && entry && entry["1"]
        ? "1"
        : pluralCategory(scaledStr, locale);
    const pattern = compactDecimalPattern(locale, key, count, compactStyle) ?? other;
    parsed = parseCompactPattern(pattern);
    if (parsed.zeros === 0) {
      const literal = parsed.prefix + parsed.suffix;
      return { int: "", frac: "", negative, zero: false, prefix: "", suffix: literal };
    }
    if (parsed.zeros !== d0) {
      keyExp = String(key).length - 1;
      scaled = magShift(mag, -(keyExp - (parsed.zeros - 1)));
      [intS, fracS] = digitsFor(scaled, cOpts, "decimal", negative);
    }
    const minInt = options.minimumIntegerDigits ?? 1;
    if (intS.length < minInt) intS = "0".repeat(minInt - intS.length) + intS;
    const zero = /^0+$/.test(intS) && /^0*$/.test(fracS);
    return { int: intS, frac: fracS, negative, zero, prefix: parsed.prefix, suffix: parsed.suffix };
  }
  return fluentDecimalCore(v, cOpts, data, negativeZero);
}

function assembleCore(core: Core, options: FluentNumberOptions, data: FluentData, style: Style): string {
  const negative = core.negative;
  const zero = core.zero;
  let sign = signFor(negative, zero, options);
  if (style === "currency" && (options.currencyDisplay ?? "symbol") === "name") {
    return assembleCurrencyName(core, options, data, sign);
  }

  let prefix = "";
  let suffix = "";
  if (style === "percent" || style === "currency") {
    const [pos, neg] = patternFor(style, options, data);
    if (negative && neg !== null && sign === "minus") {
      [prefix, suffix] = neg;
      sign = null;
    } else {
      [prefix, suffix] = pos;
    }
  }

  const pieces: Piece[] = [];
  if (sign !== null) {
    pieces.push([sign === "minus" ? "minusSign" : "plusSign", sign === "minus" ? data.minus : data.plus]);
  }
  if (prefix !== "") pieces.push(["literal", prefix]);
  if ((core.prefix ?? "") !== "") pieces.push(["literal", core.prefix]);
  appendBody(pieces, core.int, core.frac, data, options);
  if ((core.suffix ?? "") !== "") pieces.push(["literal", core.suffix]);
  if (suffix !== "") pieces.push(["literal", suffix]);
  return pieces.map((piece) => piece[1]).join("");
}

function assembleCurrencyName(
  core: Core,
  options: FluentNumberOptions,
  data: FluentData,
  sign: "minus" | "plus" | null,
): string {
  const locale = data.locale || "en-US";
  const code = String(options.currency ?? "");
  const count = core.frac === "" ? core.int : `${core.int}.${core.frac}`;
  const pattern = currencyPattern(code, count, locale);
  if (pattern === null || pattern === undefined) {
    throw new CldrError(`no currency pattern for ${JSON.stringify(code)} in ${JSON.stringify(locale)}`);
  }
  const pieces: Piece[] = [];
  if (sign !== null) {
    pieces.push([sign === "minus" ? "minusSign" : "plusSign", sign === "minus" ? data.minus : data.plus]);
  }
  appendBody(pieces, core.int, core.frac, data, options);
  const number = pieces.map((piece) => piece[1]).join("");
  return pattern.replace("{0}", () => number);
}

/** The unit style: the number core (with its sign, grouping, digits
 * and any notation decoration) fills the unit pattern's {0}; the
 * plural category comes from the formatted number (the compact /
 * scientific mantissa for those notations). */
function fluentUnitFormat(core: Core, options: FluentNumberOptions, data: FluentData): string {
  const locale = data.locale || "en-US";
  const number = assembleCore(core, options, data, "decimal");
  let count = core.frac === "" ? core.int : `${core.int}.${core.frac}`;
  if (count === "") count = "0";
  const form = String(options.unitDisplay ?? "short");
  const unitId = resolveUnitId(String(options.unit ?? ""), locale, form);
  const pattern = unitPattern(unitId, count, locale, form as "long" | "short" | "narrow");
  if (pattern === null || pattern === undefined) {
    throw new CldrError(`no unit pattern for ${JSON.stringify(options.unit)} in ${JSON.stringify(locale)}`);
  }
  return pattern.replaceAll("{0}", () => number);
}

/** A Fluent NUMBER `unit:` names the CLDR core unit identifier
 * (Intl-style: "kilometer", "kilometer-per-hour", "megabyte"); the
 * baked ids carry the category prefix (length-kilometer,
 * speed-kilometer-per-hour, digital-megabyte). The exact id wins;
 * otherwise the unique id ending in "-<name>". Anything else passes
 * through to the loud unknown-unit error. */
function resolveUnitId(unit: string, locale: string, form: string): string {
  const ids = Cldr.unitIds(locale, form);
  if (ids.includes(unit)) return unit;
  const matches = ids.filter((id) => {
    const idx = id.indexOf("-");
    return idx >= 0 && id.slice(idx + 1) === unit;
  });
  return matches.length === 1 ? matches[0] : unit;
}
