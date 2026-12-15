/**
 * CLDR RBNF rule evaluator — the spellout subset the baked rule sets
 * use (CLDR 49 via unicode-org/cldr-json), ported from the Ruby
 * reference (reference/ruby/rhoella/rbnf.rb) node for node. It
 * implements the LDML algorithm (TR35, Rule-Based Number Formatting)
 * over integers:
 *
 * * regular rules keyed by a non-negative base value (the baked key
 *   string; "11000/1000" expresses base 11000 with radix 1000)
 * * the special rules "-x" (negative), "x.x"/"0.x"/"x.0" (fraction
 *   forms; a non-integer input raises — spellout is integer-only
 *   here, loudly), "Inf"/"NaN" (never selected for integers)
 * * `<<` (the quotient number / divisor) and `>>` (the remainder) with
 *   the ICU divisor = highest power of the radix <= base; ruleset
 *   references in all four shapes: `<%%set<`, `>>%%set>`, `=%%set=`,
 *   and `=#,##0=` — a decimal FORMAT, rendered with that pattern
 *   (grouping, half-up; integer magnitudes only)
 * * `[optional]` brackets — included unless the number is an even
 *   multiple of the divisor; `[left|right]` — the TR35 alternative:
 *   the pipe's right side renders when the left bracket is omitted
 * * `$(cardinal,one{…}few{…}other{…})$` plural substitutions — the
 *   category of (number / divisor) through PluralRules
 * * multi-variant rule bodies ("a; b; c; fem;gen") render the citation
 *   variant only — the bake cuts them at the first ';'
 *
 * Anything outside this subset (fractions, `<<`/brackets in a negative
 * rule, bracket nesting, an unknown ruleset reference) raises
 * UnsupportedRuleError — never silently wrong (the normative-output
 * law).
 */
import { FluentError } from "./errors.js";
import { PluralRules } from "./plural-rules.js";

/** Raised for rule syntax beyond the documented subset — loud, never
 * silently wrong (the reference: Rhoella::Rbnf::UnsupportedRuleError). */
export class UnsupportedRuleError extends FluentError {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedRuleError";
  }
}

export type RbnfNode =
  | { tag: "text"; value: string }
  | {
      tag: "sub";
      kind: "left" | "right" | "equals" | "decimal";
      ref: string | null;
    }
  | { tag: "sub"; kind: "plural"; ref: ["cardinal" | "ordinal", Record<string, string>] }
  | { tag: "optional"; left: RbnfNode[]; right: RbnfNode[] | null };

export class Rule {
  readonly key: string;
  readonly text: string;
  readonly radix: number;
  readonly number: number | null;
  private divisorCache: number | null = null;
  private tokensCache: RbnfNode[] | null = null;
  private substitutionCountCache: number | null = null;

  /** `text` arrives pre-cut at the first ';' (the citation variant).
   * The key is the CLDR base value verbatim: a number ("0", "1000"), a
   * number/radix pair ("11000/1000"), or a special ("-x", "x.x",
   * "Inf", …). */
  constructor(key: string, text: string) {
    this.key = key;
    this.text = text;
    const slash = key.indexOf("/");
    const base = slash < 0 ? key : key.slice(0, slash);
    const radix = slash < 0 ? "" : key.slice(slash + 1);
    this.radix = radix === "" ? 10 : parseInt(radix, 10);
    this.number = /^\d+$/.test(base) ? parseInt(base, 10) : null;
  }

  get numeric(): boolean {
    return this.number !== null;
  }

  get negative(): boolean {
    return this.key === "-x";
  }

  get improperFraction(): boolean {
    return this.key === "x.x";
  }

  get properFraction(): boolean {
    return this.key === "0.x";
  }

  get master(): boolean {
    return this.key === "x.0";
  }

  /** The ICU divisor: the highest power of the radix not exceeding the
   * base value (the reference's float math verbatim, so selection
   * parity holds). */
  get divisor(): number {
    if (this.number === null) return 1;
    if (this.divisorCache === null) {
      const number = this.number;
      const exp = number > 0
        ? Math.ceil(Math.log(number) / Math.log(this.radix))
        : 1;
      const div = Math.pow(this.radix, exp);
      this.divisorCache = div > number ? Math.pow(this.radix, exp - 1) : div;
    }
    return this.divisorCache;
  }

  evenMultipleOf(value: number): boolean {
    if (!Number.isInteger(value)) return false;
    return value % this.divisor === 0;
  }

  get tokens(): RbnfNode[] {
    if (this.tokensCache === null) this.tokensCache = tokenize(this.text);
    return this.tokensCache;
  }

  get substitutionCount(): number {
    if (this.substitutionCountCache === null) {
      this.substitutionCountCache = countSubstitutions(this.tokens);
    }
    return this.substitutionCountCache;
  }
}

function countSubstitutions(tree: RbnfNode[]): number {
  let count = 0;
  for (const node of tree) {
    if (node.tag === "sub") count += 1;
    else if (node.tag === "optional") {
      count += countSubstitutions(node.left);
      if (node.right) count += countSubstitutions(node.right);
    }
  }
  return count;
}

// The token alternatives, in the reference regex's order (ordered
// alternation: `=%%set=` before `=#,##0=`, `>%%set>` before `>>`).
// Sticky anchors each scan at lastIndex.
const R_PLURAL = /\$\((cardinal|ordinal),([^)]*)\)\$/y;
const R_EREF = /=(%%?[A-Za-z0-9_-]+)=/y;
const R_DEC = /=([0#][0#,.]*)=/y;
const R_LREF = /<(%%?[A-Za-z0-9_-]+)</y;
const R_RREF = />(%%?[A-Za-z0-9_-]+)>/y;
const R_RARROW = />{1,3}/y;
const R_PATTERN = /[0#][0#,.]*/y;

interface Branch {
  node: Extract<RbnfNode, { tag: "optional" }>;
}

/** One token scan at an exact position. Returns null when no
 * alternative matches there (the caller advances one literal
 * character — the unanchored leftmost-match scan of the reference). */
function tokenAt(text: string, pos: number, hit: TokenHit): boolean {
  const ch = text[pos];
  if (ch === "$") {
    R_PLURAL.lastIndex = pos;
    const m = R_PLURAL.exec(text);
    if (m) {
      const cases = parsePluralCases(m[2]);
      const ptype = m[1] as "cardinal" | "ordinal";
      hit.end = R_PLURAL.lastIndex;
      hit.emit = (stack) => {
        stack[stack.length - 1].push({ tag: "sub", kind: "plural", ref: [ptype, cases] });
      };
      return true;
    }
    return false;
  }
  if (ch === "=") {
    R_EREF.lastIndex = pos;
    let m = R_EREF.exec(text);
    if (m) {
      const ref = m[1];
      hit.end = R_EREF.lastIndex;
      hit.emit = (stack) => {
        stack[stack.length - 1].push({ tag: "sub", kind: "equals", ref });
      };
      return true;
    }
    R_DEC.lastIndex = pos;
    m = R_DEC.exec(text);
    if (m) {
      const ref = m[1];
      hit.end = R_DEC.lastIndex;
      hit.emit = (stack) => {
        stack[stack.length - 1].push({ tag: "sub", kind: "decimal", ref });
      };
      return true;
    }
    return false;
  }
  if (ch === "<") {
    R_LREF.lastIndex = pos;
    const m = R_LREF.exec(text);
    if (m) {
      const ref = m[1];
      hit.end = R_LREF.lastIndex;
      hit.emit = (stack) => {
        stack[stack.length - 1].push({ tag: "sub", kind: "left", ref });
      };
      return true;
    }
    if (text.startsWith("<<", pos)) {
      hit.end = pos + 2;
      hit.emit = (stack) => {
        stack[stack.length - 1].push({ tag: "sub", kind: "left", ref: null });
      };
      return true;
    }
    return false;
  }
  if (ch === ">") {
    R_RREF.lastIndex = pos;
    const m = R_RREF.exec(text);
    if (m) {
      const ref = m[1];
      hit.end = R_RREF.lastIndex;
      hit.emit = (stack) => {
        stack[stack.length - 1].push({ tag: "sub", kind: "right", ref });
      };
      return true;
    }
    R_RARROW.lastIndex = pos;
    const run = R_RARROW.exec(text);
    if (run) {
      hit.end = R_RARROW.lastIndex;
      hit.emit = (stack) => {
        stack[stack.length - 1].push({ tag: "sub", kind: "right", ref: null });
      };
      return true;
    }
    return false;
  }
  if (ch === "[") {
    hit.end = pos + 1;
    hit.emit = (stack, branches) => {
      const node: Extract<RbnfNode, { tag: "optional" }> = {
        tag: "optional", left: [], right: null,
      };
      branches.push({ node });
      stack[stack.length - 1].push(node);
      stack.push(node.left);
    };
    return true;
  }
  if (ch === "]") {
    hit.end = pos + 1;
    hit.emit = (stack, branches) => {
      if (branches.length === 0) {
        throw new UnsupportedRuleError("unmatched ] in rbnf rule");
      }
      branches.pop();
      stack.pop();
    };
    return true;
  }
  if (ch === "|") {
    hit.end = pos + 1;
    hit.emit = (stack, branches) => {
      if (branches.length === 0) {
        throw new UnsupportedRuleError("| outside brackets in rbnf rule");
      }
      const branch = branches[branches.length - 1];
      if (branch.node.right) {
        throw new UnsupportedRuleError("nested | in rbnf rule");
      }
      branch.node.right = [];
      stack.pop();
      stack.push(branch.node.right);
    };
    return true;
  }
  if (ch === "0" || ch === "#") {
    R_PATTERN.lastIndex = pos;
    const run = R_PATTERN.exec(text)!;
    const value = run[0];
    hit.end = R_PATTERN.lastIndex;
    hit.emit = (stack) => {
      // A bare decimal pattern outside '=' is plaintext (the ICU
      // spellout rules never rely on it; the reference does the same).
      stack[stack.length - 1].push({ tag: "text", value });
    };
    return true;
  }
  return false;
}

interface TokenHit {
  end: number;
  emit: (stack: RbnfNode[][], branches: Branch[]) => void;
}

function parsePluralCases(cases: string): Record<string, string> {
  const out: Record<string, string> = {};
  const pattern = /([A-Za-z]+)\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(cases)) !== null) out[m[1]] = m[2];
  return out;
}

/** Tokenizes one rule body into a tree: a list of
 * {tag: "text"} / {tag: "sub"} nodes, with brackets parsed to
 * {tag: "optional", left, right} (right is null without a pipe). The
 * reference scans with an unanchored regex: the span between token
 * matches is literal text. */
export function tokenize(text: string): RbnfNode[] {
  const root: RbnfNode[] = [];
  const stack: RbnfNode[][] = [root];
  const branches: Branch[] = [];
  let pos = 0;
  let literal = "";
  const hit: TokenHit = { end: 0, emit: () => {} };
  while (pos < text.length) {
    if (tokenAt(text, pos, hit)) {
      if (literal !== "") {
        stack[stack.length - 1].push({ tag: "text", value: literal });
        literal = "";
      }
      hit.emit(stack, branches);
      pos = hit.end;
    } else {
      literal += text[pos];
      pos += 1;
    }
  }
  if (literal !== "") stack[stack.length - 1].push({ tag: "text", value: literal });
  if (branches.length !== 0) {
    throw new UnsupportedRuleError(
      `unclosed bracket in rbnf rule ${JSON.stringify(text)}`);
  }
  return root;
}

/** The rules in CLDR file order: the special rules first, then the
 * numeric rules ascending by base (the selection search relies on the
 * ascending order; a stable sort keeps duplicate-base pairs). */
export class RuleSet {
  readonly name: string;
  readonly rules: Rule[];

  constructor(name: string, rulesHash: Record<string, string>) {
    this.name = name;
    const rules = Object.entries(rulesHash).map(([key, text]) => new Rule(key, text));
    const numerics = rules
      .filter((rule) => rule.numeric)
      .sort((a, b) => (a.number as number) - (b.number as number));
    this.rules = [...rules.filter((rule) => !rule.numeric), ...numerics];
  }

  /** The selection algorithm (LDML: the rule with the highest base
   * value not exceeding the number): negative numbers use the -x rule;
   * a rule with two substitutions whose base is NOT a multiple of its
   * divisor hands an even-multiple number to the PREVIOUS rule (the
   * ICU booster-pair rule). Below the lowest base, the lowest numeric
   * rule applies. */
  ruleFor(value: number): Rule | null {
    if (!Number.isInteger(value)) {
      if (value < 0) {
        const negative = this.rules.find((rule) => rule.negative);
        if (negative) return negative;
      }
      const improper = this.rules.find((rule) => rule.improperFraction);
      const proper = this.rules.find((rule) => rule.properFraction);
      if (Math.abs(value) < 1 && proper) return proper;
      if (improper) return improper;
      const master = this.rules.find((rule) => rule.master);
      if (master) return master;
      throw new UnsupportedRuleError(
        `no fraction rule for ${value} in ${this.name} (x.x, 0.x or x.0)`);
    }
    if (value < 0) {
      const negative = this.rules.find((rule) => rule.negative);
      if (negative) return negative;
    }
    const rule = this.numericRuleFor(Math.abs(value));
    if (!rule) return this.firstNumericRule();
    if (
      rule.substitutionCount === 2 &&
      !rule.evenMultipleOf(rule.number as number) &&
      rule.evenMultipleOf(Math.abs(value))
    ) {
      return this.previousRuleFor(rule) ?? rule;
    }
    return rule;
  }

  private numericRuleFor(value: number): Rule | null {
    for (let i = this.rules.length - 1; i >= 0; i--) {
      const rule = this.rules[i];
      if (rule.numeric && (rule.number as number) <= value) return rule;
    }
    return null;
  }

  private firstNumericRule(): Rule | null {
    return this.rules.find((rule) => rule.numeric) ?? null;
  }

  private previousRuleFor(rule: Rule): Rule | null {
    const index = this.rules.indexOf(rule);
    return index > 0 ? this.rules[index - 1] : null;
  }
}

/** A baked ruleset GROUP ("SpelloutRules"): ruleset names keyed by
 * their CLDR name with % prefixes stripped (%% marks private — not
 * user-addressable, reachable through references only). */
export class Group {
  readonly locale: string;
  private readonly sets: Map<string, RuleSet>;

  constructor(sets: Record<string, Record<string, string>>, locale: string) {
    this.locale = locale;
    this.sets = new Map(
      Object.entries(sets).map(([key, rules]) => [
        stripName(key),
        new RuleSet(key, rules),
      ]),
    );
  }

  formatNumber(number: number, setName: string): string {
    const set = this.sets.get(stripName(setName));
    if (!set) {
      throw new UnsupportedRuleError(
        `ruleset ${JSON.stringify(setName)} is not in this group`);
    }
    number = coerceNumber(number);
    const rule = set.ruleFor(number);
    if (!rule) {
      throw new UnsupportedRuleError(`no rule for ${number} in ${setName}`);
    }
    if (rule.negative) {
      const ok = rule.tokens.every(
        (node) => node.tag === "text" ||
          (node.tag === "sub" && node.kind === "right"),
      );
      if (!ok) {
        throw new UnsupportedRuleError(
          `the -x rule of ${setName} uses <<, brackets or =X= — unsupported`);
      }
    }
    return this.render(rule.tokens, number, rule, set, rule.negative);
  }

  private render(
    nodes: RbnfNode[],
    number: number,
    rule: Rule,
    set: RuleSet,
    negative: boolean,
  ): string {
    let out = "";
    for (const node of nodes) {
      if (node.tag === "text") {
        out += node.value;
      } else if (node.tag === "optional") {
        if (rule.evenMultipleOf(Math.abs(number))) {
          if (node.right) out += this.render(node.right, number, rule, set, negative);
        } else {
          out += this.render(node.left, number, rule, set, negative);
        }
      } else {
        out += this.substitution(node, number, rule, set, negative);
      }
    }
    return out;
  }

  private substitution(
    node: Extract<RbnfNode, { tag: "sub" }>,
    number: number,
    rule: Rule,
    set: RuleSet,
    negative: boolean,
  ): string {
    const { kind, ref } = node;
    if (!Number.isInteger(number)) {
      return this.fractionSubstitution(kind, ref, number, rule, set, negative);
    }
    switch (kind) {
      case "left": {
        if (negative) {
          throw new UnsupportedRuleError("<< is not allowed in a negative rule");
        }
        return this.formatValue(Math.trunc(Math.abs(number) / rule.divisor), ref, set);
      }
      case "right": {
        // The negative rule substitutes the magnitude; remainders keep
        // the sign otherwise (the reference's semantics).
        const magnitude = negative
          ? Math.abs(number)
          : Math.abs(number) % rule.divisor;
        return this.formatValue(magnitude, ref, set);
      }
      case "equals": {
        if (negative) {
          throw new UnsupportedRuleError("=X= is not allowed in a negative rule");
        }
        return ref !== null && ref.startsWith("%")
          ? this.formatValue(Math.abs(number), ref, set)
          : formatDecimal(Math.abs(number), ref ?? "");
      }
      case "decimal":
        return formatDecimal(Math.abs(number), ref ?? "");
      case "plural": {
        const [type, cases] = ref;
        const category = PluralRules.category(
          String(Math.trunc(Math.abs(number) / rule.divisor)),
          this.locale,
          type,
        );
        return cases[category] ?? cases["other"] ?? "";
      }
    }
  }

  /** The fraction-rule substitutions (the rule is x.x, 0.x or x.0):
   * << is the integral part; >> the fractional part (digit-by-digit by
   * default, or a referenced fraction rule set); =pattern= a decimal
   * format; $(...)$ a plural over the value. */
  private fractionSubstitution(
    kind: string,
    ref: unknown,
    number: number,
    rule: Rule,
    set: RuleSet,
    negative: boolean,
  ): string {
    if (kind === "left") {
      if (negative) {
        throw new UnsupportedRuleError("<< is not allowed in a negative rule");
      }
      return this.formatValue(Math.trunc(Math.abs(number)), ref as string | null, set);
    }
    if (kind === "right") {
      if (negative) {
        return this.formatValue(Math.abs(number), ref as string | null, set);
      }
      return this.fractionRight(number, ref as string | null, set);
    }
    if (kind === "equals") {
      const reference = ref as string | null;
      return reference !== null && reference.startsWith("%")
        ? this.formatValue(number, reference, set)
        : formatDecimal(number, reference ?? "");
    }
    if (kind === "decimal") {
      return formatDecimal(number, (ref as string | null) ?? "");
    }
    // plural
    const [type, cases] = ref as ["cardinal" | "ordinal", Record<string, string>];
    const category = PluralRules.category(String(number), this.locale, type);
    return cases[category] ?? cases["other"] ?? "";
  }

  /** The >> of a fraction rule: without a reference, the fraction
   * digits one at a time through this ruleset, space-joined (the TR35
   * "four five six"); with >%set>, that set becomes a fraction rule
   * set — its rules' base values are candidate denominators. */
  private fractionRight(number: number, ref: string | null, set: RuleSet): string {
    const digits = fractionDigits(number);
    if (ref === null) {
      return digits
        .split("")
        .map((digit) => this.formatValue(parseInt(digit, 10), null, set))
        .join(" ");
    }
    const target = this.sets.get(stripName(ref));
    if (!target) {
      throw new UnsupportedRuleError(
        `unknown ruleset reference ${JSON.stringify(ref)}`);
    }
    const rule = fractionRuleFor(target, digits);
    if (!rule) {
      throw new UnsupportedRuleError(`no fraction rule in ${JSON.stringify(ref)}`);
    }
    const numerator = numeratorFor(rule, digits);
    return this.renderFractionRule(rule.tokens, numerator, rule, target);
  }

  /** Render a rule of a fraction rule set: << is the numerator (the
   * fraction times the rule's base value), $(...)$ the plural over
   * the numerator. */
  private renderFractionRule(
    nodes: RbnfNode[],
    numerator: number,
    rule: Rule,
    target: RuleSet,
  ): string {
    let out = "";
    for (const node of nodes) {
      if (node.tag === "text") {
        out += node.value;
      } else if (node.tag === "optional") {
        if (rule.evenMultipleOf(numerator)) {
          if (node.right) out += this.renderFractionRule(node.right, numerator, rule, target);
        } else {
          out += this.renderFractionRule(node.left, numerator, rule, target);
        }
      } else if (node.kind === "left" || node.kind === "right") {
        out += this.formatValue(numerator, node.ref as string | null, target);
      } else if (node.kind === "equals") {
        const reference = node.ref as string | null;
        out += reference !== null && reference.startsWith("%")
          ? this.formatValue(numerator, reference, target)
          : formatDecimal(numerator, reference ?? "");
      } else if (node.kind === "decimal") {
        out += formatDecimal(numerator, (node.ref as string | null) ?? "");
      } else {
        const [type, cases] = node.ref as ["cardinal" | "ordinal", Record<string, string>];
        const category = PluralRules.category(String(numerator), this.locale, type);
        out += cases[category] ?? cases["other"] ?? "";
      }
    }
    return out;
  }

  /** A substitution target: a referenced ruleset ("%name" → strip the
   * prefixes) or the current ruleset. */
  private formatValue(value: number, ref: string | null, set: RuleSet): string {
    let target: RuleSet | null = null;
    if (ref !== null) {
      target = this.sets.get(stripName(ref)) ?? null;
      if (!target) {
        throw new UnsupportedRuleError(
          `unknown ruleset reference ${JSON.stringify(ref)}`);
      }
    }
    const rule = (target ?? set).ruleFor(value);
    if (!rule) throw new UnsupportedRuleError(`no rule for ${value}`);
    return this.render(rule.tokens, value, rule, target ?? set, rule.negative);
  }
}

/** A minimal ICU DecimalFormat pattern ("#,##0", "0", "0.0",
 * "#,##0.#"): three-digit grouping, half-up — the same decimal-string
 * math NUMBER uses; spellout feeds it integers. */
function formatDecimal(number: number, pattern: string): string {
  if (!Number.isInteger(number)) {
    const digits = fractionDigits(number);
    const intPart = Math.trunc(Math.abs(number));
    let grouped = String(intPart).replace(/(\d)(?=(\d{3})+$)/g, "$1,");
    if (!pattern.includes(",")) grouped = grouped.split(",").join("");
    const sign = number < 0 ? "-" : "";
    const dot = pattern.indexOf(".");
    if (dot < 0) return `${sign}${grouped}`;
    const spec = pattern.slice(dot + 1);
    const minimum = (spec.match(/0/g) ?? []).length;
    const maximum = minimum + (spec.match(/#/g) ?? []).length;
    let frac = digits.slice(0, maximum).padEnd(minimum, "0");
    if (frac === "" || (minimum === 0 && /^0+$/.test(frac))) {
      return `${sign}${grouped}`;
    }
    return `${sign}${grouped}.${frac}`;
  }
  let digits = String(Math.abs(number)).replace(/(\d)(?=(\d{3})+$)/g, "$1,");
  if (!pattern.includes(",")) digits = digits.split(",").join("");
  return `${number < 0 ? "-" : ""}${digits}`;
}

/** Coerce the public number argument: a finite decimal number in
 * canonical digits (an exponent notation is outside the subset). */
function coerceNumber(number: number): number {
  if (!Number.isFinite(number)) {
    throw new UnsupportedRuleError(`not a number: ${number}`);
  }
  if (!/^-?\d+(\.\d+)?$/.test(String(Math.abs(number)))) {
    throw new UnsupportedRuleError(`not a number: ${number}`);
  }
  return number;
}

/** The fraction digits of a fractional number (trailing zeros
 * stripped); assumes Number.isInteger(number) is false. */
function fractionDigits(number: number): string {
  const text = String(Math.abs(number));
  const dot = text.indexOf(".");
  return dot < 0 ? "" : text.slice(dot + 1).replace(/0+$/, "");
}

function gcdBig(a: bigint, b: bigint): bigint {
  while (b !== 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

/** The ICU fraction-rule-set selection: the rule whose base value is
 * the closest denominator for the fraction (the LCM distance search);
 * when two consecutive rules share a base value, the second serves the
 * numerator != 1 cases ("one third" / "two thirds"). */
function fractionRuleFor(target: RuleSet, digits: string): Rule | null {
  const rules = target.rules.filter((rule) => rule.numeric);
  if (rules.length === 0) return null;
  const denom = 10n ** BigInt(digits.length);
  const fracNum = BigInt(digits);
  let lcm = 1n;
  for (const rule of rules) {
    const value = BigInt(rule.number as number);
    lcm = (lcm / gcdBig(lcm, value)) * value;
  }
  const numerator = (2n * fracNum * lcm + denom) / (2n * denom);
  let best: Rule | null = null;
  let bestDiff: bigint | null = null;
  for (const rule of rules) {
    let diff = (numerator * BigInt(rule.number as number)) % lcm;
    if (lcm - diff < diff) diff = lcm - diff;
    if (bestDiff === null || diff < bestDiff) {
      best = rule;
      bestDiff = diff;
      if (diff === 0n) break;
    }
  }
  const index = best === null ? -1 : rules.indexOf(best);
  if (index >= 0 && index + 1 < rules.length &&
      rules[index + 1].number === (best as Rule).number) {
    if (numeratorFor(best as Rule, digits) !== 1) {
      best = rules[index + 1];
    }
  }
  return best;
}

function numeratorFor(rule: Rule, digits: string): number {
  const denom = 10n ** BigInt(digits.length);
  const fracNum = BigInt(digits);
  const base = BigInt(rule.number as number);
  return Number((2n * fracNum * base + denom) / (2n * denom));
}

/** The CLDR ruleset name with up to two leading % prefixes stripped
 * (the reference: delete_prefix("%") twice). */
export function stripName(name: string): string {
  return name.replace(/^%%?/, "");
}
