/**
 * CLDR unit conversion (rhoella/rhoella#445): conversion between CLDR
 * unit identifiers from the sealed conversion tables (rhoella-cldr
 * data/unit-conversion.json: the SI/IEC prefixes, the unit quantities
 * and base units, the 157 convertUnit factors and offsets with their
 * raw expressions, the unit-id components and the deprecated unit
 * aliases) and the locale's unit preferences (data/unit-preferences.json)
 * applied to pick the preferred unit for a quantity and usage (TR35
 * Part 6, Unit Conversion and Unit Preferences).
 *
 * Port of the Ruby reference reference/ruby/rhoella/unit_conversion.rb:
 * the conversion to the base unit is `value × factor + offset`, back
 * `(base − offset) / factor` (a missing factor is 1, a missing offset
 * 0). Compound unit ids are decomposed per the TR35 unit grammar into
 * their single units (prefixes, power tokens `square-` / `cubic-` /
 * `powN-`, unit constants like `100`, the `per` denominator) and
 * reduced to a dimension vector of the base units; two units are
 * convertible when their dimension vectors are equal. The deprecated
 * unit ids resolve through the unit alias table first. Beaufort uses
 * the wind scale `v = 0.836 × B^(3/2)` m/s (double precision, rounded to
 * 12 significant digits).
 *
 * Arithmetic is exact rational (BigInt numerator/denominator — the
 * decimal factor/offset strings are read as exact decimals). The result
 * is a plain decimal string: the exact decimal when it terminates,
 * otherwise rounded half-up to 15 significant digits (12 for the
 * floating-point Beaufort conversion), no exponent, trailing zeros
 * stripped.
 *
 * Mixed units: `foot-and-inch`, `minute-and-second`, `pound-and-ounce`
 * — a chain of units of the same dimension, largest first.
 * convertUnitToParts decomposes the value: every part but the last is
 * the truncated (toward zero) integer count, the last carries the
 * remaining exact value; the sign is applied to each part.
 *
 * Preferences: convertUnitToPreferred derives the quantity from the
 * input unit, looks the locale's ranked preference list for the
 * quantity and usage (TR35 usage truncation through the baked
 * unitPreference), and returns the first ranked unit whose threshold
 * `geq` (given in the candidate's largest unit; implicit 0 for the last
 * candidate and 1 otherwise; compared against the absolute value in
 * base units) the value reaches.
 *
 * Errors: UnknownUnitError (an unknown unit id), IncompatibleUnitsError
 * (different dimensions, or an incoherent mixed chain),
 * UnitConversionError (the Beaufort scale on a negative force or
 * speed), and RangeError for the reference's ArgumentError (a mixed
 * unit id as the `from` of a single value, a mixed `to` in
 * convertUnit, a non-numeric value).
 */
import { Cldr, UNIT_PREFERENCE_CATEGORIES } from "./cldr.js";
import { Context } from "./context.js";
import { FluentError } from "./errors.js";

/** The base error of the unit-conversion surface (the reference's
 * Rhoella::UnitConversion::Error). */
export class UnitConversionError extends FluentError {
  constructor(message: string) {
    super(message);
    this.name = "UnitConversionError";
  }
}
/** An unknown unit id. */
export class UnknownUnitError extends UnitConversionError {
  constructor(message: string) {
    super(message);
    this.name = "UnknownUnitError";
  }
}
/** Units of different dimensions, or an incoherent mixed chain. */
export class IncompatibleUnitsError extends UnitConversionError {
  constructor(message: string) {
    super(message);
    this.name = "IncompatibleUnitsError";
  }
}

/** The value argument: a decimal String, a number (its shortest
 * round-trip decimal) or a bigint. */
export type UnitValue = string | number | bigint;

/** One part of a mixed-unit chain. */
export interface UnitPart {
  unit: string;
  value: string;
}

/** The preferred-unit result: the chosen unit id and its parts. */
export interface PreferredUnit {
  unit: string;
  parts: UnitPart[];
}

/** The options of convertUnitToPreferred. */
export interface PreferredUnitOptions {
  locale?: string;
  usage?: string;
}

interface UnitConversionArtifact {
  cldr_release?: string;
  prefixes: Record<string, { symbol?: string; power10?: number; power2?: number }>;
  constants: Record<string, { expression?: string; value?: string }>;
  quantities: Record<string, { base_unit: string }>;
  base_units: Record<string, string>;
  units: Record<
    string,
    {
      base_unit: string;
      factor?: string;
      factor_expression?: string;
      offset?: string;
      offset_expression?: string;
      special?: string;
      systems?: string[];
    }
  >;
  unit_aliases?: Record<string, { replacement: string; reason?: string }>;
  usage_aliases?: Record<string, { replacement: string; reason?: string }>;
}

interface Parsed {
  id: string;
  dims: Record<string, number>;
  factor: Rat | null;
  offset: Rat | null;
  special: string | null;
  parts: Parsed[] | null;
}

// ---- exact rational arithmetic (BigInt) ------------------------------------

interface Rat {
  n: bigint;
  d: bigint;
}

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function rat(n: bigint, d = 1n): Rat {
  if (d === 0n) throw new RangeError("division by zero");
  let nn = n;
  let dd = d;
  if (dd < 0n) {
    nn = -nn;
    dd = -dd;
  }
  const g = gcd(nn, dd);
  return { n: nn / g, d: dd / g };
}

function ratAdd(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d + b.n * a.d, a.d * b.d);
}

function ratSub(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d - b.n * a.d, a.d * b.d);
}

function ratMul(a: Rat, b: Rat): Rat {
  return rat(a.n * b.n, a.d * b.d);
}

function ratDiv(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d, a.d * b.n);
}

function ratNeg(a: Rat): Rat {
  return { n: -a.n, d: a.d };
}

function ratAbs(a: Rat): Rat {
  return a.n < 0n ? { n: -a.n, d: a.d } : a;
}

function ratCmp(a: Rat, b: Rat): number {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
}

function ratPow(base: Rat, exp: number): Rat {
  if (exp === 0) return rat(1n);
  const e = Math.abs(exp);
  const p = rat(base.n ** BigInt(e), base.d ** BigInt(e));
  return exp < 0 ? ratDiv(rat(1n), p) : p;
}

function ratPow10(exp: number): Rat {
  if (exp >= 0) return rat(10n ** BigInt(exp));
  return rat(1n, 10n ** BigInt(-exp));
}

function ratPow2(exp: number): Rat {
  if (exp >= 0) return rat(2n ** BigInt(exp));
  return rat(1n, 2n ** BigInt(-exp));
}

function ratTrunc(a: Rat): bigint {
  return a.n / a.d; // BigInt division truncates toward zero
}

/** Parse a decimal string (optional sign, fraction, exponent) or a
 * p/q fraction as an exact rational; null when malformed. */
function parseDecimalRat(text: string): Rat | null {
  const s = text.trim();
  const frac = /^([+-]?\d+)\/(\d+)$/.exec(s);
  if (frac) {
    const d = BigInt(frac[2]);
    if (d === 0n) return null;
    return rat(BigInt(frac[1]), d);
  }
  const m = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m) return null;
  const sign = m[1] === "-" ? -1n : 1n;
  const intPart = m[2];
  const fracPart = m[3] ?? "";
  const exp = m[4] ? parseInt(m[4], 10) : 0;
  if (!Number.isFinite(exp)) return null;
  const digits = BigInt(intPart + fracPart);
  const scale = exp - fracPart.length;
  const signed = sign * digits;
  return scale >= 0
    ? rat(signed * 10n ** BigInt(scale))
    : rat(signed, 10n ** BigInt(-scale));
}

/** A value as an exact rational: a decimal String, a JS number (its
 * shortest round-trip decimal) or a bigint. Raises RangeError for a
 * non-numeric value (the reference's ArgumentError). */
function toRational(value: unknown): Rat {
  if (typeof value === "bigint") return rat(value);
  if (typeof value === "number") {
    if (Number.isNaN(value) || !Number.isFinite(value)) {
      throw new RangeError(`not a number: ${JSON.stringify(value)}`);
    }
    const parsed = parseDecimalRat(String(value));
    if (parsed === null) throw new RangeError(`not a number: ${JSON.stringify(value)}`);
    return parsed;
  }
  if (typeof value === "string") {
    const parsed = parseDecimalRat(value);
    if (parsed === null) throw new RangeError(`not a decimal number: ${JSON.stringify(value)}`);
    return parsed;
  }
  throw new RangeError(`not a number: ${JSON.stringify(value)}`);
}

// ---- plain-decimal formatting (the reference's format_decimal) -------------

function renderPlain(n: bigint, scale: number): string {
  const digits = n.toString();
  if (scale <= 0) return digits + "0".repeat(-scale);
  let out: string;
  if (digits.length <= scale) {
    out = `0.${"0".repeat(scale - digits.length)}${digits}`;
  } else {
    out = `${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`;
  }
  out = out.replace(/0+$/, "");
  if (out.endsWith(".")) out = out.slice(0, -1);
  return out;
}

/** A rational as a plain decimal string: exact when it terminates,
 * else rounded half-up to `sig` significant digits. */
function formatDecimal(r: Rat, sig = 15): string {
  if (r.n === 0n) return "0";
  const sign = r.n < 0n ? "-" : "";
  const a = ratAbs(r);
  let e = a.n.toString().length - a.d.toString().length;
  while (ratCmp(a, ratPow10(e)) < 0) e -= 1;
  while (ratCmp(a, ratPow10(e + 1)) >= 0) e += 1;
  const scale = sig - 1 - e;
  const scaled = ratMul(a, ratPow10(scale));
  const q = scaled.n / scaled.d;
  const rem = scaled.n % scaled.d;
  const n = rem * 2n >= scaled.d ? q + 1n : q;
  return sign + renderPlain(n, scale);
}

function formatNumber(x: Rat | number): string {
  if (typeof x === "number") return formatDecimal(toRational(String(x)), 12);
  return formatDecimal(x, 15);
}

// ---- helpers ---------------------------------------------------------------

const hasOwn = (obj: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

function memo<T>(key: string, loader: () => T): T {
  const cache = Context.unitConversion;
  if (cache.has(key)) return cache.get(key) as T;
  const value = loader();
  cache.set(key, value);
  return value;
}

function artifact(): UnitConversionArtifact {
  return Cldr.unitConversion() as unknown as UnitConversionArtifact;
}

function dimsKey(dims: Record<string, number>): string {
  return Object.keys(dims)
    .sort()
    .map((atom) => `${atom}:${dims[atom]}`)
    .join(",");
}

function dimsEqual(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => hasOwn(b, k) && a[k] === b[k]);
}

// ---- unit id parsing -------------------------------------------------------

function resolveAlias(id: string): string {
  const aliases = artifact().unit_aliases ?? {};
  let cur = id;
  for (let i = 0; i < 10; i += 1) {
    const entry = hasOwn(aliases, cur) ? aliases[cur] : undefined;
    if (!entry) break;
    if (entry.replacement === cur) break;
    cur = entry.replacement;
  }
  return cur;
}

function usageString(usage: string): string {
  const aliases = artifact().usage_aliases ?? {};
  let cur = usage;
  for (let i = 0; i < 10; i += 1) {
    const entry = hasOwn(aliases, cur) ? aliases[cur] : undefined;
    if (!entry) break;
    if (entry.replacement === cur) break;
    cur = entry.replacement;
  }
  return cur;
}

function constantToken(t: string): boolean {
  return /^[1-9][0-9]*(?:e[1-9][0-9]*)?$/.test(t);
}

function constantValue(t: string): Rat {
  const parts = t.split("e");
  const mantissa = BigInt(parts[0]);
  const exp = parts.length > 1 ? parseInt(parts[1], 10) : 0;
  return ratMul(rat(mantissa), ratPow10(exp));
}

function parseDecimalStrict(text: string): Rat {
  const parsed = parseDecimalRat(text);
  if (parsed === null) throw new RangeError(`not a decimal number: ${JSON.stringify(text)}`);
  return parsed;
}

function unitFactor(entry: { factor?: string; factor_expression?: string }): Rat {
  const expr = entry.factor_expression;
  const v = expr ? exprValue(expr) : null;
  return v ?? parseDecimalStrict(entry.factor ?? "1");
}

function unitOffset(entry: { offset?: string; offset_expression?: string }): Rat {
  if (!entry.offset) return rat(0n);
  const expr = entry.offset_expression;
  const v = expr ? exprValue(expr) : null;
  return v ?? parseDecimalStrict(entry.offset);
}

function exprValue(expr: string): Rat | null {
  const cache = memo("exprs", () => new Map<string, Rat | null>());
  if (cache.has(expr)) return cache.get(expr) ?? null;
  const value = evalExpr(expr, cache);
  cache.set(expr, value);
  return value;
}

function constValue(name: string, cache: Map<string, Rat | null>): Rat | null {
  const consts = artifact().constants ?? {};
  if (!hasOwn(consts, name)) return null;
  const c = consts[name];
  if (c.expression && !c.expression.includes(name)) {
    let v: Rat | null;
    if (cache.has(c.expression)) v = cache.get(c.expression) ?? null;
    else {
      v = evalExpr(c.expression, cache);
      cache.set(c.expression, v);
    }
    if (v !== null) return v;
  }
  return c.value ? parseDecimalRat(c.value) : null;
}

/** Evaluate a CLDR unit-expression as an exact rational over the
 * constants table (`*` binds tighter than `/`; numbers may carry an
 * E exponent). Null when the grammar is not understood. */
function evalExpr(expr: string, cache: Map<string, Rat | null>): Rat | null {
  const tokens =
    expr.match(/[*/]|[0-9]+(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?|[A-Za-z_][A-Za-z0-9_]*|[^\s*/]+/g) ??
    [];
  if (tokens.length === 0) return null;
  let num = rat(1n);
  let den = rat(1n);
  let inDen = false;
  let expectFactor = true;
  const numberRe = /^[0-9]+(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?$/;
  for (const t of tokens) {
    if (t === "*") {
      if (expectFactor !== false) return null;
      expectFactor = true;
    } else if (t === "/") {
      if (expectFactor !== false) return null;
      inDen = true;
      expectFactor = true;
    } else {
      if (!expectFactor) return null;
      const v = numberRe.test(t) ? parseDecimalRat(t) : constValue(t, cache);
      if (v === null) return null;
      if (inDen) den = ratMul(den, v);
      else num = ratMul(num, v);
      expectFactor = false;
    }
  }
  if (expectFactor) return null;
  return ratDiv(num, den);
}

function prefixes(): [string, { power10?: number; power2?: number }][] {
  return memo("prefixes", () =>
    Object.entries(artifact().prefixes).sort((a, b) => b[0].length - a[0].length),
  );
}

function dimsOf(baseId: string): Record<string, number> | null {
  return memo(`dims:${baseId}`, () => {
    const units = artifact().units;
    const dims: Record<string, number> = {};
    let sign = 1;
    const tokens = baseId.split("-");
    let i = 0;
    let ok = true;
    while (i < tokens.length) {
      let t = tokens[i];
      if (t === "per") {
        sign = -1;
        i += 1;
        continue;
      }
      let power = 1;
      if (t === "square") {
        power = 2;
        i += 1;
        t = tokens[i];
      } else if (t === "cubic") {
        power = 3;
        i += 1;
        t = tokens[i];
      } else {
        const m = /^pow(\d+)$/.exec(t);
        if (m) {
          power = parseInt(m[1], 10);
          i += 1;
          t = tokens[i];
        }
      }
      if (t === undefined || !hasOwn(units, t) || units[t].base_unit !== t) {
        ok = false;
        break;
      }
      dims[t] = (dims[t] ?? 0) + sign * power;
      i += 1;
    }
    for (const key of Object.keys(dims)) {
      if (dims[key] === 0) delete dims[key];
    }
    return ok ? dims : null;
  });
}

function matchUnit(
  tokens: string[],
  i: number,
): [string, number, Rat] | null {
  const units = artifact().units;
  for (let len = tokens.length - i; len >= 1; len -= 1) {
    const joined = tokens.slice(i, i + len).join("-");
    if (hasOwn(units, joined)) return [joined, i + len, rat(1n)];
  }
  const t = tokens[i];
  if (hasOwn(units, t)) return [t, i + 1, rat(1n)];
  for (const [pname, prec] of prefixes()) {
    if (!t.startsWith(pname) || t.length <= pname.length) continue;
    const rest = t.slice(pname.length);
    if (!hasOwn(units, rest)) continue;
    const pf =
      prec.power10 !== undefined
        ? ratPow10(prec.power10)
        : ratPow2(prec.power2 ?? 0);
    return [rest, i + 1, pf];
  }
  return null;
}

function parseCore(id: string): Parsed | null {
  const units = artifact().units;
  if (hasOwn(units, id)) {
    const entry = units[id];
    const dims = dimsOf(entry.base_unit);
    if (dims === null) return null;
    if (entry.special) {
      return { id, dims, factor: null, offset: null, special: entry.special, parts: null };
    }
    const factor = unitFactor(entry);
    const offset = unitOffset(entry);
    return { id, dims, factor, offset, special: null, parts: null };
  }
  let numTokens: string[];
  let denTokens: string[];
  const chunks = id.split("-per-");
  if (id.startsWith("per-")) {
    numTokens = [];
    denTokens = id.slice(4).split("-");
  } else if (chunks.length > 1) {
    numTokens = chunks[0].split("-");
    denTokens = chunks.slice(1).flatMap((c) => c.split("-"));
  } else {
    numTokens = id.split("-");
    denTokens = [];
  }
  const dims: Record<string, number> = {};
  let factor = rat(1n);
  let special: string | null = null;

  const sides: [string[], number][] = [
    [numTokens, 1],
    [denTokens, -1],
  ];
  for (const [tokens, sign] of sides) {
    let i = 0;
    while (i < tokens.length) {
      let t = tokens[i];
      if (t === "") {
        i += 1;
        continue;
      }
      let power = 1;
      if (t === "square") {
        power = 2;
        i += 1;
        t = tokens[i];
      } else if (t === "cubic") {
        power = 3;
        i += 1;
        t = tokens[i];
      } else {
        const m = /^pow(\d+)$/.exec(t);
        if (m) {
          power = parseInt(m[1], 10);
          i += 1;
          t = tokens[i];
        }
      }
      if (t === undefined) return null;

      if (constantToken(t) && !hasOwn(units, t)) {
        const cf = constantValue(t);
        factor = ratMul(factor, ratPow(cf, sign * power));
        i += 1;
        continue;
      }

      const found = matchUnit(tokens, i);
      if (found === null) return null;
      const [key, nextI, prefixFactor] = found;
      const entry = units[key];
      const entryDims = dimsOf(entry.base_unit);
      if (entryDims === null) return null;
      const exponent = sign * power;
      for (const atom of Object.keys(entryDims)) {
        dims[atom] = (dims[atom] ?? 0) + exponent * entryDims[atom];
      }
      const uf = unitFactor(entry);
      factor = ratMul(factor, ratPow(ratMul(prefixFactor, uf), exponent));
      if (
        entry.special &&
        exponent === 1 &&
        prefixFactor.n === 1n &&
        prefixFactor.d === 1n &&
        tokens === numTokens &&
        numTokens.length === 1 &&
        denTokens.length === 0
      ) {
        special = entry.special;
      }
      i = nextI;
    }
  }
  for (const key of Object.keys(dims)) {
    if (dims[key] === 0) delete dims[key];
  }
  return { id, dims, factor, offset: rat(0n), special, parts: null };
}

function parse(unit: string): Parsed {
  let id = String(unit).trim();
  if (id === "") throw new UnknownUnitError(`unknown unit ${JSON.stringify(unit)}`);
  id = resolveAlias(id);
  if (id === "") throw new UnknownUnitError(`unknown unit ${JSON.stringify(unit)}`);
  if (id.includes("-and-")) {
    const chain = id.split("-and-").map((part) => parseCore(part));
    if (chain.some((p) => p === null)) {
      throw new UnknownUnitError(`unknown unit ${JSON.stringify(unit)}`);
    }
    const parsed = chain as Parsed[];
    const dims = parsed[0].dims;
    if (!parsed.every((p) => dimsEqual(p.dims, dims) && p.special === null)) {
      throw new IncompatibleUnitsError(
        `the mixed unit ${JSON.stringify(unit)} combines units that are not convertible`,
      );
    }
    return { id, dims, factor: null, offset: null, special: null, parts: parsed };
  }
  const parsed = parseCore(id);
  if (parsed === null) throw new UnknownUnitError(`unknown unit ${JSON.stringify(unit)}`);
  return parsed;
}

function quantityForDims(dims: Record<string, number>): string | null {
  const key = dimsKey(dims);
  const table = memo("quantities", () => {
    const h: Record<string, string> = {};
    const quantities = artifact().quantities ?? {};
    for (const qname of Object.keys(quantities)) {
      const d = dimsOf(quantities[qname].base_unit);
      if (d === null) continue;
      const k = dimsKey(d);
      if (!hasOwn(h, k)) h[k] = qname;
    }
    return h;
  });
  return hasOwn(table, key) ? table[key] : null;
}

function canonicalBaseUnit(dims: Record<string, number>): string {
  const key = dimsKey(dims);
  const table = memo("base_units", () => {
    const h: Record<string, string> = {};
    const baseUnits = artifact().base_units ?? {};
    for (const bid of Object.keys(baseUnits)) {
      const d = dimsOf(bid);
      if (d === null) continue;
      const k = dimsKey(d);
      if (!hasOwn(h, k)) h[k] = bid;
    }
    return h;
  });
  if (hasOwn(table, key)) return table[key];
  const num: string[] = [];
  const den: string[] = [];
  for (const atom of Object.keys(dims).sort()) {
    const exp = dims[atom];
    const list = exp > 0 ? num : den;
    const n = Math.abs(exp);
    const prefix = n === 1 ? "" : n === 2 ? "square-" : n === 3 ? "cubic-" : `pow${n}-`;
    list.push(`${prefix}${atom}`);
  }
  let out = num.join("-");
  if (out !== "") out += "-";
  return `${out}per-${den.join("-")}`;
}

function baseUnitFor(quantity: string | null, fromParsed: Parsed): [string, Parsed] {
  if (quantity !== null) {
    const q = artifact().quantities[quantity];
    const baseId = q.base_unit;
    return [baseId, parse(baseId)];
  }
  const baseId = canonicalBaseUnit(fromParsed.dims);
  return [baseId, parse(baseId)];
}

function convertBeaufort(value: Rat, from: Parsed, to: Parsed): number | Rat {
  if (from.special === "beaufort" && to.special === "beaufort") return value;
  if (from.special === "beaufort") {
    const b = Number(value.n) / Number(value.d);
    if (b < 0) throw new UnitConversionError("the Beaufort force cannot be negative");
    const base = 0.836 * b * Math.sqrt(b);
    return (base - Number(to.offset!.n) / Number(to.offset!.d)) /
      (Number(to.factor!.n) / Number(to.factor!.d));
  }
  const baseRat = ratAdd(ratMul(value, from.factor!), from.offset!);
  const base = Number(baseRat.n) / Number(baseRat.d);
  if (base < 0) {
    throw new UnitConversionError("a negative speed cannot be converted to Beaufort");
  }
  const c = Math.cbrt(base / 0.836);
  return c * c;
}

function convertParsed(value: Rat, from: Parsed, to: Parsed): Rat | number {
  if (!dimsEqual(from.dims, to.dims)) {
    throw new IncompatibleUnitsError(
      `${JSON.stringify(from.id)} and ${JSON.stringify(to.id)} are not convertible`,
    );
  }
  if (from.special === "beaufort" || to.special === "beaufort") {
    return convertBeaufort(value, from, to);
  }
  const base = ratAdd(ratMul(value, from.factor!), from.offset!);
  return ratDiv(ratSub(base, to.offset!), to.factor!);
}

function toUnits(to: string | string[]): string[] {
  if (Array.isArray(to)) return to.map((u) => String(u)).filter((u) => u !== "");
  const s = String(to).trim();
  return s.includes("-and-") ? s.split("-and-") : s === "" ? [] : [s];
}

function mixedFromError(from: string): RangeError {
  return new RangeError(
    `the mixed unit ${JSON.stringify(from)} cannot be the source of a single value; convert each part`,
  );
}

function mixedToError(to: string): RangeError {
  return new RangeError(
    `the mixed unit ${JSON.stringify(to)} is a chain; use convertUnitToParts`,
  );
}

function convertToPartsRat(r: Rat, from: string, to: string | string[]): UnitPart[] {
  const f = parse(from);
  if (f.parts) throw mixedFromError(from);
  const units = toUnits(to);
  if (units.length === 0) {
    throw new UnknownUnitError(`no target units for ${JSON.stringify(to)}`);
  }
  if (units.length === 1) {
    const t = parse(units[0]);
    if (t.parts) throw mixedToError(units[0]);
    return [{ unit: units[0], value: formatNumber(convertParsed(r, f, t)) }];
  }
  const parts: UnitPart[] = [];
  let rem = r;
  let remUnit = f;
  for (let idx = 0; idx < units.length; idx += 1) {
    const uid = units[idx];
    const t = parse(uid);
    if (t.parts) throw mixedToError(uid);
    const v = convertParsed(rem, remUnit, t);
    if (idx < units.length - 1) {
      if (typeof v === "number") {
        throw new IncompatibleUnitsError("no mixed chain on a non-linear unit");
      }
      const n = ratTrunc(v);
      parts.push({ unit: uid, value: formatDecimal(rat(n)) });
      rem = ratSub(v, rat(n));
      remUnit = t;
    } else {
      parts.push({ unit: uid, value: formatNumber(v) });
    }
  }
  return parts;
}

function preferredFallback(
  r: Rat,
  f: Parsed,
  baseId: string,
  baseParsed: Parsed,
): PreferredUnit {
  return {
    unit: baseId,
    parts: [{ unit: baseId, value: formatNumber(convertParsed(r, f, baseParsed)) }],
  };
}

function chooseCandidate(
  prefs: Record<string, unknown>[],
  v: Rat,
  baseParsed: Parsed,
  _baseId: string,
): string | null {
  for (let idx = 0; idx < prefs.length; idx += 1) {
    const cand = prefs[idx];
    const uid = String(cand.unit ?? "");
    const geq = hasOwn(cand, "geq")
      ? parseDecimalRat(String(cand.geq))
      : idx === prefs.length - 1
        ? rat(0n)
        : rat(1n);
    if (geq === null) continue;
    const largest = uid.includes("-and-") ? uid.split("-and-")[0] : uid;
    try {
      const t = parse(largest);
      if (!dimsEqual(t.dims, baseParsed.dims)) continue;
      const threshold = convertParsed(geq, t, baseParsed);
      const thr: Rat = typeof threshold === "number" ? toRational(String(threshold)) : threshold;
      if (ratCmp(v, thr) >= 0) return uid;
    } catch (e) {
      if (e instanceof UnitConversionError) continue;
      throw e;
    }
  }
  return null;
}

// ---- public surfaces -------------------------------------------------------

/** Convert a value between two unit ids; returns the plain decimal
 * String. Throws IncompatibleUnitsError for different dimensions,
 * UnknownUnitError for an unknown id, RangeError for a mixed unit id. */
export function convertUnit(value: UnitValue, from: string, to: string): string {
  const f = parse(from);
  if (f.parts) throw mixedFromError(from);
  const t = parse(to);
  if (t.parts) throw mixedToError(to);
  return formatNumber(convertParsed(toRational(value), f, t));
}

/** Decompose a value into a chain of target units (a mixed unit id like
 * "foot-and-inch" or an array of unit ids), returning
 * [{ unit, value }]. */
export function convertUnitToParts(
  value: UnitValue,
  from: string,
  to: string | string[],
): UnitPart[] {
  return convertToPartsRat(toRational(value), from, to);
}

/** Apply the locale's unit preferences: returns { unit, parts } — the
 * selected unit id and its decomposed parts. Locale defaults to
 * "en-US", usage to "default". */
export function convertUnitToPreferred(
  value: UnitValue,
  from: string,
  options: PreferredUnitOptions = {},
): PreferredUnit {
  const locale = options.locale ?? "en-US";
  const usage = options.usage ?? "default";
  const f = parse(from);
  if (f.parts) throw mixedFromError(from);
  const r = toRational(value);
  const u = usageString(usage);
  const quantity = quantityForDims(f.dims);
  const [baseId, baseParsed] = baseUnitFor(quantity, f);
  const category = quantity !== null && UNIT_PREFERENCE_CATEGORIES.includes(quantity);
  const prefs = category ? Cldr.unitPreference(quantity, locale, u) : null;
  if (prefs === null || prefs.length === 0) {
    return preferredFallback(r, f, baseId, baseParsed);
  }
  const baseValue = convertParsed(r, f, baseParsed);
  const v = ratAbs(
    typeof baseValue === "number" ? toRational(String(baseValue)) : baseValue,
  );
  const chosen = chooseCandidate(prefs, v, baseParsed, baseId);
  if (chosen === null) return preferredFallback(r, f, baseId, baseParsed);
  if (chosen.includes("-and-")) {
    return { unit: chosen, parts: convertToPartsRat(r, from, chosen.split("-and-")) };
  }
  const t = parse(chosen);
  if (!dimsEqual(t.dims, f.dims)) {
    throw new IncompatibleUnitsError(
      `preferred unit ${JSON.stringify(chosen)} is not convertible from ${JSON.stringify(from)}`,
    );
  }
  return {
    unit: chosen,
    parts: [{ unit: chosen, value: formatNumber(convertParsed(r, f, t)) }],
  };
}

/** The quantity (CLDR unit category) of a unit id — "kilometer" →
 * "length", "mile-per-hour" → "speed", "foot-and-inch" → "length" — or
 * null for an unknown id or a unit with no quantity. */
export function unitQuantity(unit: string): string | null {
  try {
    const p = parse(unit);
    return quantityForDims(p.dims);
  } catch (e) {
    if (e instanceof UnknownUnitError) return null;
    throw e;
  }
}
