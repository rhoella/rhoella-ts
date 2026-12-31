/**
 * Unicode text segmentation (rhoella/rhoella#442): the UAX #29 extended
 * grapheme-cluster, word and sentence boundaries and the UAX #14
 * line-break opportunities, evaluated directly from the sealed CLDR rule
 * chains (rhoella-cldr data/segmentation-rules.json — the CLDR 49
 * common/segments rulesets) over the sealed Unicode property tables
 * (data/unicode-properties.json, UCD 18.0.0). No ICU: the rules and the
 * properties are data.
 *
 * Port of the Ruby reference (reference/ruby/rhoella/segmentation.rb):
 * the rule notation (TR35 Part 5), the two transform rules (the ignore
 * rule and the remap rule) and the compiled matcher are line-for-line
 * with the reference, so every leg produces the same boundaries.
 *
 * Boundaries are Unicode code point (scalar value) offsets into the
 * text — an astral character (an emoji, a CJK extension-B ideograph)
 * counts as one — so `Array.from(text).slice(0, offset).join("")`
 * slices at a boundary. JS strings are UTF-16; the rules run over the
 * code point array and the offsets are converted back.
 *
 * The sealed artifacts are read through the Data layer (verified
 * against the manifest seal); compiled rulesets live in the Context
 * layer keyed `<kind>/<locale>`, dropped with the data they were
 * compiled from.
 */
import { Cldr, CldrError } from "./cldr.js";
import { Context } from "./context.js";
import type { CompiledSegmentation } from "./context.js";

/** The break kinds the surfaces evaluate. */
export const SEGMENT_KINDS: readonly string[] = ["grapheme", "word", "sentence", "line"];

/** The kind argument aliases (strings accepted; the reference's symbols
 * map to the same names). */
const KIND_ALIASES: Record<string, string> = {
  grapheme: "grapheme",
  graphemes: "grapheme",
  grapheme_cluster: "grapheme",
  grapheme_clusters: "grapheme",
  word: "word",
  words: "word",
  sentence: "sentence",
  sentences: "sentence",
  line: "line",
  lines: "line",
};

/** The last Unicode scalar value. */
const MAX_CP = 0x10ffff;

/** The remap target aliases: CLDR writes the LB10 target as the letter
 * A — UAX #14's "treat as AL" (the $AL variable). */
const REMAP_TARGETS: Record<string, string> = { A: "AL" };

/** The code point a remapped position is classified as: a plain Latin
 * letter (Line_Break=AL, gc=Ll, East_Asian_Width=Na — none of the other
 * properties the line rules test), so every rule atom sees the
 * remapped character as an ordinary AL character. */
const REMAP_REPRESENTATIVE = 0x61; // 'a'

export type Range = readonly [number, number];

/** The sealed `segmentation-rules.json` artifact (CLDR 49.1
 * common/segments): the grapheme/word/sentence/line rulesets and the
 * locale override sections (el, en-US-POSIX, ja, zh, zh-Hant). */
export interface SegmentationRulesArtifact {
  cldr_release?: string;
  unicode_version?: string;
  properties_artifact?: string;
  suppressions_artifact?: string;
  rulesets: Record<
    string,
    {
      variables: { id: string; definition: string }[];
      rules: { id: string; rule: string }[];
    }
  >;
  locales?: Record<
    string,
    Record<
      string,
      {
        variables?: { id: string; definition: string }[];
        rules?: { id: string; rule: string }[];
      }
    >
  >;
}

/** The sealed `unicode-properties.json` artifact (UCD 18.0.0): the
 * property tables as sorted, disjoint, inclusive [lo, hi] ranges, with
 * the UCD alias tables. */
export interface UnicodePropertiesArtifact {
  cldr_release?: string;
  unicode_version: string;
  properties: Record<string, Record<string, Range[]>>;
  property_aliases?: Record<string, string>;
  value_aliases?: Record<string, Record<string, string>>;
}

/** A set of Unicode scalar values as sorted, disjoint, inclusive
 * [lo, hi] ranges — the UnicodeSet subset the baked rules use. */
export class ClassSet {
  readonly ranges: ReadonlyArray<Range>;

  constructor(ranges: ReadonlyArray<Range>) {
    this.ranges = normalizeRanges(ranges);
  }

  static universe(): ClassSet {
    return new ClassSet([[0, MAX_CP]]);
  }

  static empty(): ClassSet {
    return new ClassSet([]);
  }

  get isEmpty(): boolean {
    return this.ranges.length === 0;
  }

  union(other: ClassSet): ClassSet {
    return new ClassSet([...this.ranges, ...other.ranges]);
  }

  intersect(other: ClassSet): ClassSet {
    const out: Range[] = [];
    const a = this.ranges;
    const b = other.ranges;
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      const lo = a[i][0] > b[j][0] ? a[i][0] : b[j][0];
      const hi = a[i][1] < b[j][1] ? a[i][1] : b[j][1];
      if (lo <= hi) out.push([lo, hi]);
      if (a[i][1] < b[j][1]) i += 1;
      else j += 1;
    }
    return new ClassSet(out);
  }

  difference(other: ClassSet): ClassSet {
    const out: Range[] = [];
    const b = other.ranges;
    for (const [lo, hi] of this.ranges) {
      let cur = lo;
      for (const [blo, bhi] of b) {
        if (blo > hi) break;
        if (bhi < cur) continue;
        if (cur < blo) out.push([cur, blo - 1]);
        cur = bhi + 1;
        if (cur > hi) break;
      }
      if (cur <= hi) out.push([cur, hi]);
    }
    return new ClassSet(out);
  }

  complement(): ClassSet {
    const out: Range[] = [];
    let cur = 0;
    for (const [lo, hi] of this.ranges) {
      if (cur < lo) out.push([cur, lo - 1]);
      cur = hi + 1;
    }
    if (cur <= MAX_CP) out.push([cur, MAX_CP]);
    return new ClassSet(out);
  }

  member(cp: number): boolean {
    const r = this.ranges;
    let lo = 0;
    let hi = r.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [a, b] = r[mid];
      if (cp < a) hi = mid - 1;
      else if (cp > b) lo = mid + 1;
      else return true;
    }
    return false;
  }
}

function normalizeRanges(ranges: ReadonlyArray<Range>): ReadonlyArray<Range> {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const [lo, hi] = sorted[i];
    const last = out[out.length - 1];
    if (lo <= last[1] + 1) {
      if (hi > last[1]) last[1] = hi;
    } else {
      out.push([lo, hi]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The rule AST nodes. A class node carries its bit mask in the per-ruleset
// class registry (assigned by Ruleset after compilation) — a BigInt so a
// ruleset with more than 31 classes (the UAX #14 line ruleset) keeps one
// distinct bit per class.
// ---------------------------------------------------------------------------

interface ClassNode {
  t: "class";
  set: ClassSet;
  mask: bigint;
}

type AnchorNode = { t: "sot" } | { t: "eot" };

interface SeqNode {
  t: "seq";
  children: Node[];
  rev: Node[];
}

interface AltNode {
  t: "alt";
  children: Node[];
}

interface RepNode {
  t: "rep";
  child: Node;
  min: number;
  max: number | null;
}

type Node = ClassNode | AnchorNode | SeqNode | AltNode | RepNode;

const SOT: AnchorNode = { t: "sot" };
const EOT: AnchorNode = { t: "eot" };

// ---------------------------------------------------------------------------
// \p{...} / \P{...} property escapes against the sealed
// unicode-properties.json artifact (UCD 18.0.0): properties keyed by
// canonical name, values by canonical value name, with the UCD alias
// tables; a lone name is a binary property (\p{Extended_Pictographic} →
// True) or a Script value (\p{Hiragana} → Script=Hiragana).
// ---------------------------------------------------------------------------

class Properties {
  private props: Record<string, Record<string, Range[]>>;
  private propAliases: Record<string, string>;
  private valueAliases: Record<string, Record<string, string>>;
  private cache = new Map<string, ClassSet>();

  constructor(artifact: UnicodePropertiesArtifact) {
    this.props = artifact.properties;
    this.propAliases = artifact.property_aliases ?? {};
    this.valueAliases = artifact.value_aliases ?? {};
  }

  property(text: string, negated: boolean): ClassSet {
    const set = this.lookup(text);
    return negated ? set.complement() : set;
  }

  private lookup(text: string): ClassSet {
    const cached = this.cache.get(text);
    if (cached !== undefined) return cached;
    const built = this.build(text);
    this.cache.set(text, built);
    return built;
  }

  private build(text: string): ClassSet {
    const eq = text.indexOf("=");
    const name = (eq >= 0 ? text.slice(0, eq) : text).trim();
    const value = eq >= 0 ? text.slice(eq + 1).trim() : undefined;
    const prop = Object.prototype.hasOwnProperty.call(this.propAliases, name)
      ? this.propAliases[name]
      : name;
    if (!Object.prototype.hasOwnProperty.call(this.props, prop)) {
      const script = this.scriptValue(name);
      if (script === null) {
        throw new CldrError(`segmentation: unknown Unicode property ${JSON.stringify(name)}`);
      }
      return this.fromTable("Script", script);
    }
    if (value === undefined) {
      if (Object.prototype.hasOwnProperty.call(this.props[prop], "True")) {
        return this.fromTable(prop, "True");
      }
      throw new CldrError(`segmentation: property ${JSON.stringify(name)} needs a value`);
    }
    const aliases = this.valueAliases[prop];
    const canon =
      aliases && Object.prototype.hasOwnProperty.call(aliases, value) ? aliases[value] : value;
    if (!Object.prototype.hasOwnProperty.call(this.props[prop], canon)) {
      throw new CldrError(`segmentation: unknown value ${JSON.stringify(value)} for property ${prop}`);
    }
    return this.fromTable(prop, canon);
  }

  private scriptValue(name: string): string | null {
    const aliases = this.valueAliases["Script"] ?? {};
    const canon = Object.prototype.hasOwnProperty.call(aliases, name) ? aliases[name] : name;
    const table = this.props["Script"];
    return table && Object.prototype.hasOwnProperty.call(table, canon) ? canon : null;
  }

  private fromTable(prop: string, value: string): ClassSet {
    return new ClassSet(this.props[prop][value]);
  }
}

// ---------------------------------------------------------------------------
// The rule-syntax parser: pattern text → AST, resolving variables through
// the supplied resolver (an undefined variable is the empty set). Every
// class node it creates is collected in `classes` for the ruleset's class
// registry. Operates on code points (Array.from) so the indexing matches
// the Ruby reference's character indexing exactly.
// ---------------------------------------------------------------------------

const WHITESPACE = new Set([" ", "\t", "\n", "\r", "\f", "\v"]);

class Parser {
  private cps: string[] = [];
  private pos = 0;

  constructor(
    private properties: Properties,
    private classes: ClassNode[],
    private resolver: (name: string) => Node | null,
  ) {}

  parse(text: string): Node {
    this.cps = Array.from(text);
    this.pos = 0;
    const node = this.parseAlt();
    this.skipWs();
    if (this.pos < this.cps.length) {
      this.syntax(`trailing ${JSON.stringify(this.cps.slice(this.pos).join(""))}`);
    }
    return node;
  }

  private syntax(message: string): never {
    throw new CldrError(
      `segmentation: rule syntax error: ${message} in ${JSON.stringify(this.cps.join(""))}`,
    );
  }

  private peek(): string | undefined {
    return this.cps[this.pos];
  }

  private skipWs(): void {
    while (this.pos < this.cps.length && WHITESPACE.has(this.cps[this.pos])) this.pos += 1;
  }

  private expect(char: string): void {
    this.skipWs();
    if (this.peek() !== char) this.syntax(`expected ${JSON.stringify(char)}`);
    this.pos += 1;
  }

  private parseAlt(): Node {
    const alts = [this.parseSeq()];
    for (;;) {
      this.skipWs();
      if (this.peek() !== "|") break;
      this.pos += 1;
      alts.push(this.parseSeq());
    }
    return alts.length === 1 ? alts[0] : { t: "alt", children: alts };
  }

  private parseSeq(): Node {
    const items: Node[] = [];
    for (;;) {
      this.skipWs();
      const c = this.peek();
      if (c === undefined || c === "|" || c === ")") break;
      let node = this.parseAtom();
      this.skipWs();
      const q = this.peek();
      if (q === "*") {
        this.pos += 1;
        node = { t: "rep", child: node, min: 0, max: null };
      } else if (q === "+") {
        this.pos += 1;
        node = { t: "rep", child: node, min: 1, max: null };
      } else if (q === "?") {
        this.pos += 1;
        node = { t: "rep", child: node, min: 0, max: 1 };
      }
      items.push(node);
    }
    return { t: "seq", children: items, rev: [...items].reverse() };
  }

  private parseAtom(): Node {
    const c = this.peek();
    switch (c) {
      case "(": {
        this.pos += 1;
        const node = this.parseAlt();
        this.expect(")");
        return node;
      }
      case "[":
        return this.classNode(this.parseSet());
      case "\\":
        return this.classNode(this.parseEscapeSet());
      case "$":
        this.pos += 1;
        return this.lookupVar(this.parseName());
      case ".":
        this.pos += 1;
        return this.classNode(ClassSet.universe());
      case "^":
        this.pos += 1;
        return SOT;
      default:
        return this.syntax(`unexpected ${JSON.stringify(c)}`);
    }
  }

  private classNode(set: ClassSet): ClassNode {
    const node: ClassNode = { t: "class", set, mask: 0n };
    this.classes.push(node);
    return node;
  }

  private parseName(): string {
    const start = this.pos;
    while (this.pos < this.cps.length && /[A-Za-z0-9_]/.test(this.cps[this.pos])) {
      this.pos += 1;
    }
    if (this.pos === start) this.syntax("variable name expected");
    return this.cps.slice(start, this.pos).join("");
  }

  /** A variable reference in pattern position: the resolver's AST node;
   * an undefined variable is the empty set. */
  private lookupVar(name: string): Node {
    const node = this.resolver(name);
    return node ?? this.classNode(ClassSet.empty());
  }

  /** A \p{...} / \P{...} escape or \uXXXX / escaped literal, as a set. */
  private parseEscapeSet(): ClassSet {
    if (this.cps[this.pos] === "\\" && (this.cps[this.pos + 1] === "p" || this.cps[this.pos + 1] === "P")) {
      const negated = this.cps[this.pos + 1] === "P";
      this.pos += 2;
      this.expect("{");
      const close = this.cps.indexOf("}", this.pos);
      if (close < 0) this.syntax("unterminated property escape");
      const name = this.cps.slice(this.pos, close).join("");
      this.pos = close + 1;
      return this.properties.property(name, negated);
    }
    this.pos += 1;
    const cp = this.escapedChar();
    return new ClassSet([[cp, cp]]);
  }

  /** The character after a backslash: \uXXXX, \u{...}, \x{...} or a
   * literal (quoted) character. */
  private escapedChar(): number {
    const c = this.peek();
    if (c === undefined) this.syntax("unterminated escape");
    if (c === "u") {
      const next = this.cps[this.pos + 1];
      if (next !== undefined && /[0-9A-Fa-f]/.test(next)) return this.fourHex();
      return this.bracketedHex(4);
    }
    if (c === "x") return this.bracketedHex(2);
    this.pos += 1;
    return c.codePointAt(0) as number;
  }

  private fourHex(): number {
    this.pos += 1;
    const hex = this.cps.slice(this.pos, this.pos + 4).join("");
    if (!/^[0-9A-Fa-f]{4}$/.test(hex)) this.syntax("\\u escape needs four hex digits");
    this.pos += 4;
    return parseInt(hex, 16);
  }

  private bracketedHex(min: number): number {
    this.pos += 1;
    if (this.peek() !== "{") this.syntax("expected {");
    const close = this.cps.indexOf("}", this.pos);
    if (close < 0) this.syntax("unterminated hex escape");
    const hex = this.cps.slice(this.pos + 1, close).join("");
    if (!/^[0-9A-Fa-f]{1,6}$/.test(hex)) this.syntax("bad hex escape");
    const cp = parseInt(hex, 16);
    if (cp > MAX_CP || hex.length < min) this.syntax("code point out of range");
    this.pos = close + 1;
    return cp;
  }

  /** [ ... ] — UnicodeSet: union by juxtaposition, `&` intersection and
   * `-` difference left to right, `^` complement. */
  private parseSet(): ClassSet {
    this.expect("[");
    this.skipWs();
    let negate = false;
    if (this.peek() === "^") {
      negate = true;
      this.pos += 1;
      this.skipWs();
    }
    let acc: ClassSet | null = null;
    for (;;) {
      this.skipWs();
      const c = this.peek();
      if (c === undefined) this.syntax("unterminated set");
      if (c === "]") {
        this.pos += 1;
        break;
      }
      if ((c === "&" || c === "-") && acc !== null) {
        this.pos += 1;
        const rhs = this.parseSetItem();
        acc = c === "&" ? acc.intersect(rhs) : acc.difference(rhs);
      } else {
        const item = this.parseSetItem();
        acc = acc !== null ? acc.union(item) : item;
      }
    }
    const result = acc ?? ClassSet.empty();
    return negate ? result.complement() : result;
  }

  private parseSetItem(): ClassSet {
    this.skipWs();
    const c = this.peek();
    if (c === "[") return this.parseSet();
    if (c === "\\") return this.parseEscapeSet();
    if (c === "$") {
      this.pos += 1;
      const node = this.resolver(this.parseName());
      return node === null ? ClassSet.empty() : this.toSet(node);
    }
    if (c === undefined) return this.syntax("unterminated set");
    this.pos += 1;
    const cp = c.codePointAt(0) as number;
    return new ClassSet([[cp, cp]]);
  }

  private toSet(node: Node): ClassSet {
    if (node.t === "class") return node.set;
    if (node.t === "alt") {
      return node.children.reduce((a, ch) => a.union(this.toSet(ch)), ClassSet.empty());
    }
    if (node.t === "seq") {
      if (node.children.length !== 1) this.syntax("sequence in set context");
      return this.toSet(node.children[0]);
    }
    return this.syntax(`non-class in set context (${node.t})`);
  }
}

// ---------------------------------------------------------------------------
// Compiled rule pattern nodes — the matcher over a class-mask array. A
// rule side compiles its AST into these: single-class atoms become mask
// tests (class), single-class quantifiers become run walks (star, plus,
// maybe), anchors stay zero-width checks, and everything else is a
// sequence / alternation / repetition of them. Matching is anchored at a
// position and scans in a direction (+1 right, -1 left); success is
// reported through a continuation.
// ---------------------------------------------------------------------------

type CPat =
  | { t: "class"; mask: bigint }
  | { t: "star"; mask: bigint }
  | { t: "plus"; mask: bigint }
  | { t: "maybe"; mask: bigint }
  | { t: "anchor"; kind: "sot" | "eot" }
  | { t: "seq"; elements: CPat[] }
  | { t: "alt"; elements: CPat[] }
  | { t: "rep"; child: CPat; min: number; max: number | null };

type Continuation = (pos: number) => boolean;

/** A rule id as an exact decimal (the ids are decimal numbers: 8 < 8.1 <
 * 9 < 15.3 < 15.11 — the reference's `Rational(id)` order). */
interface DecId {
  n: bigint;
  d: bigint;
}

function numericId(id: string): DecId {
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(id.trim());
  if (!m) throw new CldrError(`segmentation: rule id ${JSON.stringify(id)} is not numeric`);
  const frac = m[3] ?? "";
  const negative = m[1] === "-";
  const n = BigInt((negative ? "-" : "") + m[2] + frac);
  const d = 10n ** BigInt(frac.length);
  return { n, d };
}

function compareDec(a: DecId, b: DecId): number {
  const left = a.n * b.d;
  const right = b.n * a.d;
  return left < right ? -1 : left > right ? 1 : 0;
}

interface RuleStep {
  type: "rule";
  num: DecId;
  noBreak: boolean;
  leftAst?: Node;
  rightAst?: Node;
  left?: CPat;
  right?: CPat;
  raw?: boolean;
}

interface PairStep {
  type: "pair";
  num: DecId;
}

interface RemapStep {
  type: "remap";
  num: DecId;
}

type Step = RuleStep | PairStep | RemapStep;

/** A compiled ruleset for one break kind and (resolved) locale: the
 * merged rule chain, the class registry and the per-code-point flag
 * cache. One instance lives per Context. */
export class Ruleset {
  readonly kind: string;
  readonly locale: string | null;

  private properties: Properties;
  private varDefs = new Map<string, string[]>();
  private varValues = new Map<string, Node>();
  private varResolving: string[] = [];
  private classes: ClassNode[] = [];
  private steps: Step[] = [];
  private ignore: { num: DecId; capture: ClassSet; ignore: ClassSet } | null = null;
  private remap: { num: DecId; target: ClassSet } | null = null;
  private capNode: ClassNode | undefined;
  private ignNode: ClassNode | undefined;
  private remapNode: ClassNode | undefined;
  private capMask = 0n;
  private ignMask = 0n;
  private remapMask = 0n;
  private cpCache = new Map<number, bigint>();
  private remapFlags = 0n;

  constructor(
    kind: string,
    locale: string | null,
    artifact: SegmentationRulesArtifact,
    propsArtifact: UnicodePropertiesArtifact,
  ) {
    this.kind = kind;
    this.locale = locale;
    this.properties = new Properties(propsArtifact);
    this.compile(artifact);
    this.assignMasks();
  }

  /** The boundary offsets (Unicode code point indices) of text. For the
   * UAX #29 kinds (grapheme, word, sentence) the list always starts
   * with 0 and ends with the text length — [0] for the empty text. The
   * UAX #14 line opportunities have no start offset (LB2: never break
   * at the start of text; LB3: always break at the end) — the list is
   * every break position in (0, n], ending with n; [] for the empty
   * text. */
  boundaries(text: string): number[] {
    const cps = Array.from(text);
    const n = cps.length;
    if (n === 0) return this.kind === "line" ? [] : [0];

    const raw = cps.map((s) => this.flagsFor(s.codePointAt(0) as number));
    let attached: boolean[] | null = null;
    let posToUnit: number[] | null = null;
    let unitFlags: bigint[] = raw;
    let un = n;
    if (this.ignore !== null) {
      attached = this.attachmentMap(raw);
      const built = this.buildUnits(raw, attached);
      unitFlags = built.flags;
      posToUnit = built.posToUnit;
      un = unitFlags.length;
    }

    const out: number[] = this.kind === "line" ? [] : [0];
    for (let p = 1; p < n; p += 1) {
      if (this.breaks(p, attached, posToUnit, raw, n, unitFlags, un)) out.push(p);
    }
    out.push(n);
    return out;
  }

  /** The substrings between consecutive boundary offsets. */
  segments(text: string): string[] {
    const cps = Array.from(text);
    if (cps.length === 0) return [];
    const bounds = this.boundaries(text);
    if (bounds[0] !== 0) bounds.unshift(0);
    const out: string[] = [];
    for (let i = 0; i + 1 < bounds.length; i += 1) {
      out.push(cps.slice(bounds[i], bounds[i + 1]).join(""));
    }
    return out;
  }

  private compile(artifact: SegmentationRulesArtifact): void {
    const root = artifact.rulesets[this.kind];
    if (!root) {
      throw new CldrError(`segmentation: no ${this.kind} ruleset in segmentation-rules.json`);
    }
    const loc = this.locale !== null ? artifact.locales?.[this.locale]?.[this.kind] : undefined;

    for (const v of root.variables ?? []) this.pushDef(v.id, v.definition);
    for (const v of loc?.variables ?? []) this.pushDef(v.id, v.definition);

    const merged = new Map<string, string>();
    for (const r of root.rules ?? []) merged.set(r.id, r.rule);
    for (const r of loc?.rules ?? []) merged.set(r.id, r.rule);

    const ids = [...merged.keys()]
      .map((id) => ({ id, num: numericId(id) }))
      .sort((a, b) => compareDec(a.num, b.num));
    for (const { id, num } of ids) {
      const text = String(merged.get(id) ?? "");
      if (text.trim() === "") continue; // an empty rule deletes the rule
      if (text.includes("→")) this.compileTransform(id, num, text);
      else this.compileBoundary(num, text);
    }

    const ignoreNum = this.ignore !== null ? this.ignore.num : null;
    for (const step of this.steps) {
      if (step.type !== "rule") continue;
      step.raw = ignoreNum === null || compareDec(step.num, ignoreNum) < 0;
    }

    if (this.remap !== null && this.ignore === null) {
      throw new CldrError("segmentation: remap rule without an ignore rule");
    }
  }

  private pushDef(id: string, definition: string): void {
    let defs = this.varDefs.get(id);
    if (defs === undefined) {
      defs = [];
      this.varDefs.set(id, defs);
    }
    defs.push(definition);
  }

  private parser(curName: string | null = null, curIdx: number | null = null): Parser {
    return new Parser(this.properties, this.classes, (name) =>
      this.lookupVariable(name, curName, curIdx),
    );
  }

  /** Variable resolution (the TR35 inheritance as textual substitution,
   * the semantics the CLDR locale overrides rely on): a reference to $X
   * anywhere resolves to the FINAL definition of $X — the locale's
   * redefinition — so root variables that mention $X (the el sentence
   * $SATerm, the en-US-POSIX word $MidNumLetQ) see the locale's class.
   * A self-reference inside a definition resolves to the PREVIOUS
   * definition of the same variable (el's $STerm, the ja $Hiragana);
   * with none, or a variable defined nowhere ($FE), the empty set. */
  private lookupVariable(name: string, curName: string | null, curIdx: number | null): Node | null {
    const id = `$${name}`;
    if (curName !== null && id === curName) {
      return this.varValue(id, (curIdx as number) - 1);
    }
    return this.varValue(id, null);
  }

  private varValue(name: string, index: number | null): Node | null {
    const defs = this.varDefs.get(name);
    if (defs === undefined || defs.length === 0) return null;
    const idx = index === null ? defs.length - 1 : index;
    if (idx < 0) return null;
    const key = `${name}\u0000${idx}`;
    const cached = this.varValues.get(key);
    if (cached !== undefined) return cached;
    if (this.varResolving.includes(key)) {
      throw new CldrError(`segmentation: circular variable definition ${name}`);
    }
    this.varResolving.push(key);
    try {
      const text = defs[idx].trim();
      const node = text === "(?!.)" ? EOT : this.parser(name, idx).parse(text);
      this.varValues.set(key, node);
      return node;
    } finally {
      this.varResolving.pop();
    }
  }

  private compileBoundary(num: DecId, text: string): void {
    const idx = findBreakMarker(text);
    if (idx < 0) {
      throw new CldrError(`segmentation: rule without a break marker: ${JSON.stringify(text)}`);
    }
    const symbol = text[idx];
    const left = this.parser().parse(text.slice(0, idx));
    const right = this.parser().parse(text.slice(idx + 1));
    this.steps.push({
      type: "rule",
      num,
      noBreak: symbol === "×",
      leftAst: left,
      rightAst: right,
    });
  }

  private compileTransform(id: string, num: DecId, text: string): void {
    const arrow = text.indexOf("→");
    const lhs = text.slice(0, arrow).trim();
    const rhs = text.slice(arrow + 1).trim();
    if (lhs.startsWith("(?<X>")) this.compileIgnore(id, num, lhs, rhs);
    else this.compileRemap(id, num, lhs, rhs);
  }

  /** (?<X>[^SEP]) (IGN)* → ${X} */
  private compileIgnore(id: string, num: DecId, lhs: string, rhs: string): void {
    const [inner, rest] = this.splitNamedCapture(lhs);
    const s = rest.trim();
    if (!(s.startsWith("(") && s.endsWith(")*") && rhs === "${X}")) {
      throw new CldrError(`segmentation: unsupported transform rule ${JSON.stringify(id)}: ${lhs}`);
    }
    const capture = this.parser().parse(inner);
    const ignore = this.parser().parse(s.slice(1, -2));
    if (this.ignore !== null) {
      throw new CldrError(`segmentation: ignore rule ${JSON.stringify(id)} has two ignore rules`);
    }
    this.ignore = { num, capture: this.toSet(capture), ignore: this.toSet(ignore) };
    this.capNode = this.registerClass(this.ignore.capture);
    this.ignNode = this.registerClass(this.ignore.ignore);
    this.steps.push({ type: "pair", num });
  }

  /** ( $CM | $ZWJ ) → A */
  private compileRemap(id: string, num: DecId, lhs: string, rhs: string): void {
    const targetName = rhs.startsWith("$")
      ? rhs.slice(1)
      : Object.prototype.hasOwnProperty.call(REMAP_TARGETS, rhs)
        ? REMAP_TARGETS[rhs]
        : undefined;
    const targetNode = targetName !== undefined ? this.varValue(`$${targetName}`, null) : null;
    if (targetNode === null) {
      throw new CldrError(
        `segmentation: unsupported remap rule ${JSON.stringify(id)} (target ${JSON.stringify(rhs)})`,
      );
    }
    const lhsSet = this.toSet(this.parser().parse(lhs));
    const target = this.toSet(targetNode);
    if (!target.member(REMAP_REPRESENTATIVE)) {
      throw new CldrError(
        `segmentation: remap target ${JSON.stringify(rhs)} lacks the representative code point`,
      );
    }
    this.remap = { num, target };
    this.remapNode = this.registerClass(lhsSet);
    this.steps.push({ type: "remap", num });
  }

  private registerClass(set: ClassSet): ClassNode {
    const node: ClassNode = { t: "class", set, mask: 0n };
    this.classes.push(node);
    return node;
  }

  private splitNamedCapture(lhs: string): [string, string] {
    const cps = Array.from(lhs);
    const openUtf16 = lhs.indexOf("(?<X>");
    if (openUtf16 < 0) {
      throw new CldrError(`segmentation: unterminated capture in ${JSON.stringify(lhs)}`);
    }
    const open = Array.from(lhs.slice(0, openUtf16)).length;
    const start = open + 5;
    let depth = 0;
    let i = open;
    while (i < cps.length) {
      const ch = cps[i];
      if (ch === "[") {
        const close = cps.indexOf("]", i);
        if (close < 0) {
          throw new CldrError(`segmentation: unterminated set in ${JSON.stringify(lhs)}`);
        }
        i = close + 1;
        continue;
      } else if (ch === "(") {
        depth += 1;
      } else if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          return [cps.slice(start, i).join(""), cps.slice(i + 1).join("")];
        }
      }
      i += 1;
    }
    throw new CldrError(`segmentation: unterminated capture in ${JSON.stringify(lhs)}`);
  }

  private toSet(node: Node): ClassSet {
    if (node.t === "class") return node.set;
    if (node.t === "alt") {
      return node.children.reduce((a, ch) => a.union(this.toSet(ch)), ClassSet.empty());
    }
    if (node.t === "seq") {
      if (node.children.length !== 1) {
        throw new CldrError("segmentation: sequence in set context");
      }
      return this.toSet(node.children[0]);
    }
    throw new CldrError(`segmentation: non-class in set context (${node.t})`);
  }

  private assignMasks(): void {
    this.classes.forEach((c, i) => {
      c.mask = 1n << BigInt(i);
    });
    this.capMask = this.capNode !== undefined ? this.capNode.mask : 0n;
    this.ignMask = this.ignNode !== undefined ? this.ignNode.mask : 0n;
    this.remapMask = this.remapNode !== undefined ? this.remapNode.mask : 0n;
    this.cpCache = new Map();
    if (this.remap !== null) this.remapFlags = this.flagsFor(REMAP_REPRESENTATIVE);
    for (const step of this.steps) {
      if (step.type !== "rule") continue;
      step.left = this.compilePattern(step.leftAst as Node, -1);
      step.right = this.compilePattern(step.rightAst as Node, 1);
      step.leftAst = undefined;
      step.rightAst = undefined;
    }
  }

  private flagsFor(cp: number): bigint {
    const cached = this.cpCache.get(cp);
    if (cached !== undefined) return cached;
    let mask = 0n;
    for (const c of this.classes) {
      if (c.set.member(cp)) mask |= c.mask;
    }
    if (this.cpCache.size < 65536) this.cpCache.set(cp, mask);
    return mask;
  }

  /** The attachment map of the ignore rule: position i is attached when
   * it is an ignore character whose previous raw character matches the
   * capture class ([^SEP]) — the pair rule (¬SEP) × IGN holds at the
   * boundary i-1 | i. */
  private attachmentMap(raw: bigint[]): boolean[] {
    const n = raw.length;
    const attached = new Array<boolean>(n).fill(false);
    for (let i = 1; i < n; i += 1) {
      if ((raw[i] & this.ignMask) !== 0n && (raw[i - 1] & this.capMask) !== 0n) {
        attached[i] = true;
      }
    }
    return attached;
  }

  /** The resolved unit sequence the post-ignore rules match on: one
   * unit per base character with its attached ignore characters
   * collapsed into it; an unattached ignore character matching the
   * remap rule's left side is a unit of its own classified as the
   * remap target (LB10); every other character is a unit of its raw
   * flags. posToUnit maps an original boundary position to the unit
   * boundary index. */
  private buildUnits(
    raw: bigint[],
    attached: boolean[],
  ): { flags: bigint[]; posToUnit: number[] } {
    const n = raw.length;
    const flags: bigint[] = [];
    const posToUnit = new Array<number>(n + 1);
    for (let i = 0; i < n; i += 1) {
      posToUnit[i] = flags.length;
      if (attached[i]) continue;
      let unit = raw[i];
      if (
        this.remapMask !== 0n &&
        (unit & this.ignMask) !== 0n &&
        (unit & this.remapMask) !== 0n
      ) {
        unit = this.remapFlags;
      }
      flags.push(unit);
    }
    posToUnit[n] = flags.length;
    return { flags, posToUnit };
  }

  /** The boundary decision at position p (between p - 1 and p): the
   * first matching step wins (× → no break, ÷ → break). Rules before
   * the ignore rule match the raw character sequence at p; the pair
   * rule is the no-break of a boundary inside a unit (attached[p]);
   * rules after it match the collapsed unit sequence at the boundary's
   * unit index; the remap rule decides no boundary; when no step
   * matches, the implicit Any ÷ Any breaks. */
  private breaks(
    p: number,
    attached: boolean[] | null,
    posToUnit: number[] | null,
    raw: bigint[],
    n: number,
    unitFlags: bigint[],
    un: number,
  ): boolean {
    for (const step of this.steps) {
      if (step.type === "remap") continue;
      if (step.type === "pair") {
        if (attached !== null && attached[p]) return false;
        continue;
      }
      const matched = step.raw === true
        ? this.matchRule(step, p, raw, n)
        : this.matchRule(step, (posToUnit as number[])[p], unitFlags, un);
      if (matched) return !step.noBreak;
    }
    return true;
  }

  private matchRule(step: RuleStep, pos: number, flags: bigint[], n: number): boolean {
    const left = step.left as CPat;
    if (left.t === "class") {
      const idx = pos - 1;
      if (!(idx >= 0 && idx < n && (flags[idx] & left.mask) !== 0n)) return false;
    } else if (!this.matchCpat(left, pos, -1, flags, n, () => true)) {
      return false;
    }
    const right = step.right as CPat;
    if (right.t === "class") {
      const idx = pos;
      return idx >= 0 && idx < n && (flags[idx] & right.mask) !== 0n;
    }
    return this.matchCpat(right, pos, 1, flags, n, () => true);
  }

  /** Compile a rule-side AST into a CPat for the scan direction `dir`
   * (+1 right: sequence order; -1 left: reversed). */
  private compilePattern(node: Node, dir: 1 | -1): CPat {
    switch (node.t) {
      case "class":
        return { t: "class", mask: node.mask };
      case "sot":
      case "eot":
        return { t: "anchor", kind: node.t };
      case "alt": {
        const kids = node.children.map((c) => this.compilePattern(c, dir));
        if (kids.every((k) => k.t === "class")) {
          const mask = kids.reduce((m, k) => m | (k as { mask: bigint }).mask, 0n);
          return { t: "class", mask };
        }
        return { t: "alt", elements: kids };
      }
      case "seq": {
        const ordered = dir === 1 ? node.children : node.rev;
        const kids = ordered.map((c) => this.compilePattern(c, dir));
        if (kids.length === 0) return { t: "seq", elements: kids };
        if (kids.length === 1) return kids[0];
        return { t: "seq", elements: kids };
      }
      case "rep": {
        const child = this.compilePattern(node.child, dir);
        if (child.t === "class") {
          if (node.min === 0 && node.max === null) return { t: "star", mask: child.mask };
          if (node.min === 1 && node.max === null) return { t: "plus", mask: child.mask };
          if (node.min === 0 && node.max === 1) return { t: "maybe", mask: child.mask };
        }
        return { t: "rep", child, min: node.min, max: node.max };
      }
      default:
        throw new CldrError(`segmentation: unknown rule node ${(node as Node).t}`);
    }
  }

  /** Match a compiled pattern anchored at pos, scanning in dir; the
   * continuation is called with each position after a complete match
   * and its truthiness decides success. */
  private matchCpat(
    pat: CPat,
    pos: number,
    dir: 1 | -1,
    flags: bigint[],
    n: number,
    cont: Continuation,
  ): boolean {
    switch (pat.t) {
      case "class": {
        const idx = dir === 1 ? pos : pos - 1;
        if (!(idx >= 0 && idx < n && (flags[idx] & pat.mask) !== 0n)) return false;
        return cont(pos + dir);
      }
      case "star":
        return this.matchStar(pat.mask, pos, dir, flags, n, cont);
      case "plus": {
        const idx = dir === 1 ? pos : pos - 1;
        if (!(idx >= 0 && idx < n && (flags[idx] & pat.mask) !== 0n)) return false;
        return this.matchStar(pat.mask, pos + dir, dir, flags, n, cont);
      }
      case "maybe": {
        const idx = dir === 1 ? pos : pos - 1;
        if (idx >= 0 && idx < n && (flags[idx] & pat.mask) !== 0n) {
          if (cont(pos + dir)) return true;
        }
        return cont(pos);
      }
      case "anchor":
        return (pat.kind === "sot" ? pos === 0 : pos === n) ? cont(pos) : false;
      case "seq":
        return this.matchSeq(pat.elements, 0, pos, dir, flags, n, cont);
      case "alt": {
        for (const el of pat.elements) {
          if (this.matchCpat(el, pos, dir, flags, n, cont)) return true;
        }
        return false;
      }
      case "rep":
        return this.matchRep(pat, 0, pos, dir, flags, n, cont);
      default:
        return false;
    }
  }

  private matchSeq(
    elements: CPat[],
    i: number,
    pos: number,
    dir: 1 | -1,
    flags: bigint[],
    n: number,
    cont: Continuation,
  ): boolean {
    if (i === elements.length) return cont(pos);
    return this.matchCpat(elements[i], pos, dir, flags, n, (np) =>
      this.matchSeq(elements, i + 1, np, dir, flags, n, cont),
    );
  }

  /** Zero-or-more of one class: greedy run walk with backtracking. */
  private matchStar(
    mask: bigint,
    pos: number,
    dir: 1 | -1,
    flags: bigint[],
    n: number,
    cont: Continuation,
  ): boolean {
    if (dir === 1) {
      let q = pos;
      while (q < n && (flags[q] & mask) !== 0n) q += 1;
      while (q >= pos) {
        if (cont(q)) return true;
        q -= 1;
      }
    } else {
      let q = pos;
      while (q > 0 && (flags[q - 1] & mask) !== 0n) q -= 1;
      while (q <= pos) {
        if (cont(q)) return true;
        q += 1;
      }
    }
    return false;
  }

  private matchRep(
    rep: { child: CPat; min: number; max: number | null },
    count: number,
    pos: number,
    dir: 1 | -1,
    flags: bigint[],
    n: number,
    cont: Continuation,
  ): boolean {
    if (rep.max === null || count < rep.max) {
      const ok = this.matchCpat(rep.child, pos, dir, flags, n, (np) => {
        if (np === pos) return count + 1 >= rep.min && cont(np);
        return this.matchRep(rep, count + 1, np, dir, flags, n, cont);
      });
      if (ok) return true;
    }
    return count >= rep.min && cont(pos);
  }
}

function findBreakMarker(text: string): number {
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === "×" || c === "÷") return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Public surfaces.
// ---------------------------------------------------------------------------

function rulesetFor(kind: string, locale: string | null | undefined): CompiledSegmentation {
  const name = KIND_ALIASES[String(kind)];
  if (name === undefined) {
    throw new RangeError(
      `unknown segmentation kind ${JSON.stringify(kind)} (kinds: ${SEGMENT_KINDS.join(", ")})`,
    );
  }
  const artifact = Cldr.segmentationRules() as unknown as SegmentationRulesArtifact;
  const loc = resolveOverrideLocale(locale, artifact);
  const key = `${name}\u0000${loc ?? ""}`;
  let ruleset = Context.segmentation.get(key);
  if (ruleset === undefined) {
    const props = Cldr.unicodeProperties() as unknown as UnicodePropertiesArtifact;
    ruleset = new Ruleset(name, loc, artifact, props);
    Context.segmentation.set(key, ruleset);
  }
  return ruleset;
}

/** The locale override through the subtag ladder (the baked locales
 * section keys); null when no section applies (the root chain). */
function resolveOverrideLocale(
  locale: string | null | undefined,
  artifact: SegmentationRulesArtifact,
): string | null {
  if (locale === null || locale === undefined) return null;
  const keys = Object.keys(artifact.locales ?? {});
  const parts = String(locale).replace(/_/g, "-").split("-");
  while (parts.length > 0) {
    const candidate = parts.join("-");
    if (keys.includes(candidate)) return candidate;
    parts.pop();
  }
  return null;
}

/** The UAX #29 extended grapheme-cluster boundaries of text
 * (rhoella/rhoella#442), as Unicode code point offsets into the text
 * (an astral character counts as one), always including 0 and the text
 * length — [0] for the empty text. `locale` selects a baked CLDR
 * locale rule override through the subtag ladder; null (the default)
 * evaluates the root ruleset, as does a locale with no override. */
export function graphemeBoundaries(text: string, locale: string | null = null): number[] {
  return rulesetFor("grapheme", locale).boundaries(String(text));
}

/** The UAX #29 word boundaries of text, as code point offsets. */
export function wordBoundaries(text: string, locale: string | null = null): number[] {
  return rulesetFor("word", locale).boundaries(String(text));
}

/** The UAX #29 sentence boundaries of text, as code point offsets. The
 * CLDR abbreviation suppressions (sentenceSuppressions) are a separate
 * vocabulary the caller applies. */
export function sentenceBoundaries(text: string, locale: string | null = null): number[] {
  return rulesetFor("sentence", locale).boundaries(String(text));
}

/** The UAX #14 line-break opportunities of text, as code point offsets
 * (no 0 — LB2 never breaks at the start — ending with the text length;
 * mandatory breaks after BK, CR, LF and NL are included; [] for the
 * empty text). */
export function lineBreakOpportunities(text: string, locale: string | null = null): number[] {
  return rulesetFor("line", locale).boundaries(String(text));
}

/** The segments of text cut at its boundaries: the substrings between
 * consecutive offsets of the kind's boundary list. kind is "grapheme",
 * "word", "sentence" or "line" (the aliases graphemes, grapheme_cluster,
 * grapheme_clusters, words, sentences, lines accepted); an unknown kind
 * throws RangeError (the reference's ArgumentError). */
export function segment(
  text: string,
  kind: string,
  locale: string | null = null,
): string[] {
  return rulesetFor(kind, locale).segments(String(text));
}
