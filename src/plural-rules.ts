/**
 * CLDR plural rules, the compact rule strings — no ICU dependency,
 * ported from the Ruby reference (reference/ruby/rhoella/plural_rules.rb).
 * The selector engine resolves [one]/[other]-style variant keys against
 * the bundle locale.
 *
 * The rule strings come from the sealed CLDR data package (the optional
 * rhoella-cldr data), loaded lazily and checksum-verified. RULES stays
 * as the locale-keyed override table (the pluggability contract): an
 * entry here wins over the package, so a host can pin or patch a
 * locale without re-baking; it is tried under the full locale first,
 * then the language subtag. "other" is implicit (CLDR never lists a
 * rule for it) and the fallback.
 *
 * Three TR35 laws (rhoella/rhoella#462, the #455 findings):
 *
 *   * `n` is the ABSOLUTE value of the source number — a negative
 *     number selects the same category as its magnitude (en ordinal
 *     `-1` → one, ar cardinal `-3` → few);
 *   * the value side of a relation is an integer list: a `a..b`
 *     range matches only an integer-valued operand in [a, b] (TR35
 *     value lists are `digit+`; ICU treats `n = 3.5` against `3..10`
 *     as outside), while the operands stay exact decimals so `v`/`f`/
 *     `t` and the `%` remainder match exactly;
 *   * the table lookup is the full locale through the CLDR subtag
 *     ladder (the package's own `pt-PT` table wins over `pt`; a
 *     region with no table falls back to the language, as ICU does).
 */
import { Cldr } from "./cldr.js";

export const RULES: Record<string, Record<string, string>> = {};

/** The plural category for a decimal number string in a locale, in
 * CLDR canonical evaluation order (zero, one, two, few, many — the
 * tables keep each locale's entries in that order); the first matching
 * rule wins, "other" otherwise. `type` selects the CLDR table:
 * "cardinal" (default) or "ordinal". */
export const PluralRules = {
  category(number: string | number, locale = "en", type: "cardinal" | "ordinal" = "cardinal"): string {
    const language = PluralRules.language(locale);
    const rules = RULES[locale] ?? RULES[language] ?? Cldr.pluralRules(locale, type);
    if (!rules) return "other";

    const operands = operandsFor(String(number));
    if (!operands) return "other";
    for (const [key, rule] of Object.entries(rules)) {
      if (ruleMatch(rule, operands)) return key;
    }
    return "other";
  },

  language(locale: string): string {
    return locale.split(/[-_]/)[0];
  },
};

/** One exact decimal: an integer numerator over a power-of-ten
 * denominator (the reference's Rational over decimal strings — exact,
 * no float artifacts). Denominator > 0, not reduced (comparisons
 * cross-multiply in wide integers). */
export class Decimal {
  readonly num: bigint;
  readonly den: bigint;

  constructor(num: bigint, den: bigint) {
    this.num = num;
    this.den = den;
  }

  static parse(text: string): Decimal {
    const dot = text.indexOf(".");
    if (dot < 0) return new Decimal(BigInt(text), 1n);
    const digits = text.slice(0, dot) + text.slice(dot + 1);
    const scale = text.length - dot - 1;
    return new Decimal(BigInt(digits || "0"), 10n ** BigInt(scale));
  }

  static whole(value: bigint): Decimal {
    return new Decimal(value, 1n);
  }

  compare(other: Decimal): number {
    const left = this.num * other.den;
    const right = other.num * this.den;
    return left < right ? -1 : left > right ? 1 : 0;
  }

  equals(other: Decimal): boolean {
    return this.compare(other) === 0;
  }

  /** Floored remainder by a positive integer (the reference's
   * `value %= m` on a Rational). */
  flooredMod(m: bigint): Decimal {
    const scaled = this.num % (m * this.den);
    return new Decimal(scaled, this.den);
  }

  /** Whether the value is a whole number (the TR35 range law: a
   * `a..b` range matches integer-valued operands only). */
  isInteger(): boolean {
    return this.num % this.den === 0n;
  }
}

/** CLDR operands for a decimal string: n (absolute value — the sign
 * never enters an operand, TR35), i (integer digits, leading zeros
 * stripped), v (visible fraction digit count, trailing zeros kept),
 * w (without trailing zeros), f and t (the fraction digits as
 * integers, with/without trailing zeros), e = c (the exponent; Fluent
 * numbers carry none). */
export function operandsFor(number: string): Record<string, Decimal | number> | null {
  const m = /^-?(\d+)(?:\.(\d+))?$/.exec(number.trim());
  if (!m) return null;
  const int = m[1];
  const frac = m[2] ?? "";
  const trimmed = frac.replace(/0+$/, "");
  return {
    "n": Decimal.parse(frac === "" ? int : `${int}.${frac}`),
    "i": Decimal.whole(BigInt(int.replace(/^0+(?=\d)/, ""))),
    "v": frac.length,
    "w": trimmed.length,
    "f": Decimal.whole(frac === "" ? 0n : BigInt(frac)),
    "t": Decimal.whole(trimmed === "" ? 0n : BigInt(trimmed)),
    "e": 0,
  };
}

/** CLDR rule-matching subset: relations joined by and/or; each
 * relation is `operand [% int] (=|!=) value`, where the value side
 * is a comma-separated list of integers and a..b integer ranges (a
 * range matches integer-valued operands only, TR35).
 * The `@integer`/`@decimal` samples trailing a rule are not part of
 * matching and are dropped (the baked rules ship without them). */
export function ruleMatch(rule: string, operands: Record<string, Decimal | number>): boolean {
  if (operands === null || rule === null || rule.trim() === "") return false;
  const head = rule.split("@")[0];
  return head.split(/\bor\b/).some((disjunction) =>
    disjunction.split(/\band\b/).every((relation) => relationMatch(relation, operands)));
}

function relationMatch(relation: string, operands: Record<string, Decimal | number>): boolean {
  const m = /^\s*([niwvftec])\s*(?:%\s*(\d+))?\s*(!?=)\s*(.+?)\s*$/.exec(relation);
  if (!m) return false;
  const raw = operands[m[1]] ?? 0;
  let value = typeof raw === "number" ? Decimal.whole(BigInt(raw)) : raw;
  if (m[2] !== undefined) value = value.flooredMod(BigInt(m[2]));
  const hit = rangeList(m[4]).some((bound) =>
    bound instanceof DecimalRange
      ? value.isInteger() && value.compare(bound.begin) >= 0 && value.compare(bound.end) <= 0
      : value.equals(bound));
  return m[3] === "=" ? hit : !hit;
}

class DecimalRange {
  constructor(readonly begin: Decimal, readonly end: Decimal) {}
}

function rangeList(text: string): (Decimal | DecimalRange)[] {
  return text.split(",").map((part) => {
    const range = /^\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*$/.exec(part);
    if (range) return new DecimalRange(Decimal.parse(range[1]), Decimal.parse(range[2]));
    return Decimal.parse(part.trim());
  });
}
