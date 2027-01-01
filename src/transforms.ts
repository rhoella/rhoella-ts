/**
 * CLDR transforms — transliteration by rule (rhoella/rhoella#445): the
 * engine evaluates the sealed CLDR 49 transform rules (rhoella-cldr
 * data/transforms.json: all 380 transforms with their verbatim tRule
 * text, metadata and the alias index) over the sealed Unicode property
 * tables (data/unicode-properties.json, UCD 18.0.0) — no ICU: the rules
 * and the properties are data.
 *
 * Port of the Ruby reference reference/ruby/rhoella/transforms.rb: the
 * rule notation (TR35 Part 2, Transform Rules Syntax; ICU's
 * RuleBasedTransliterator semantics — `:: [set]` global filters,
 * `:: Name` invocations, `$var = ...` variables, `a > b`, `a < b`,
 * `a <> b`, `|` cursor, `(...)` captures, `&Name(...)` functions),
 * the UnicodeSet expressions, the matcher (before context matched right
 * to left, key and after context left to right, possessive
 * repetitions, the aether U+FFFF at the text boundaries) and the
 * predefined operations (NFC/NFD/NFKC/NFKD/Lower/Upper/Title/Null/Remove
 * and the half/fullwidth transforms).
 *
 * Public surfaces: `transforms()` (the catalogue with a `supported`
 * flag), `transformLookup(id)` (alias resolution), `transliterate(text,
 * id)`. Errors: UnknownTransformError for an id no alias names,
 * UnsupportedTransformError for a known transform outside the scope
 * (chains to transforms the package lacks). 285 of the 380 baked
 * transforms are supported; `Any-Title` (`Title`), the UnicodeSet
 * string elements (`{abc}`), `\xHH` escapes, quoted backslashes and
 * the width special-inverse pair are implemented (rhoella#470).
 *
 * Compiled rule sets live in the Context layer (`Context.transforms`),
 * dropped with the data they were compiled from.
 */
import { Cldr } from "./cldr.js";
import { Context } from "./context.js";
import { FluentError } from "./errors.js";
import { ClassSet, Properties } from "./unicode_set.js";
import type { UnicodePropertiesArtifact } from "./unicode_set.js";
import { canonicalDecompositions, normalizeCodePoints } from "./normalization.js";

export class TransformsError extends FluentError {
  constructor(message: string) {
    super(message);
    this.name = "TransformsError";
  }
}
export class UnknownTransformError extends TransformsError {
  constructor(message: string) {
    super(message);
    this.name = "UnknownTransformError";
  }
}
export class UnsupportedTransformError extends TransformsError {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedTransformError";
  }
}

type PredefOp =
  | "nfc"
  | "nfd"
  | "nfkc"
  | "nfkd"
  | "lower"
  | "upper"
  | "title"
  | "null"
  | "remove"
  | "fullwidth_halfwidth"
  | "halfwidth_fullwidth";

/** The virtual character at the boundaries of the text (ICU's
 * "aether"): U+FFFF, a noncharacter that never appears in text. */
const ETHER = 0xffff;

/** The predefined transforms (Unicode operations; ICU's Any-* IDs). */
const PREDEFINED: Record<string, PredefOp> = {
  nfc: "nfc",
  nfd: "nfd",
  nfkc: "nfkc",
  nfkd: "nfkd",
  lower: "lower",
  upper: "upper",
  title: "title",
  null: "null",
  remove: "remove",
  "fullwidth-halfwidth": "fullwidth_halfwidth",
  "halfwidth-fullwidth": "halfwidth_fullwidth",
};

const PREDEF_NAMES: Record<PredefOp, string> = {
  nfc: "NFC",
  nfd: "NFD",
  nfkc: "NFKC",
  nfkd: "NFKD",
  lower: "Lower",
  upper: "Upper",
  title: "Title",
  null: "Null",
  remove: "Remove",
  fullwidth_halfwidth: "Fullwidth-Halfwidth",
  halfwidth_fullwidth: "Halfwidth-Fullwidth",
};

/** The special inverses (ICU's registered special inverse table). */
const SPECIAL_INVERSE: Partial<Record<PredefOp, PredefOp>> = {
  nfc: "nfd",
  nfd: "nfc",
  nfkc: "nfkd",
  nfkd: "nfkc",
  lower: "upper",
  upper: "lower",
  null: "null",
  title: "lower",
  fullwidth_halfwidth: "halfwidth_fullwidth",
  halfwidth_fullwidth: "fullwidth_halfwidth",
};

// ---- artifact shapes -------------------------------------------------------

interface TransformRecord {
  id: string;
  aliases?: string[];
  backward_aliases?: string[];
  source?: string;
  target?: string;
  direction?: string;
  visibility?: string;
  variant?: string | null;
  draft?: string | null;
  rule: string;
}

interface AliasEntry {
  transform: string;
  direction: string;
}

interface TransformsArtifact {
  cldr_release?: string;
  unicode_version?: string;
  transforms: TransformRecord[];
  aliases: Record<string, AliasEntry>;
}

/** The catalogue record of one transform (the `transforms()` surface). */
export interface TransformInfo {
  id: string;
  aliases: string[];
  backward_aliases: string[];
  source: string | null;
  target: string | null;
  direction: string | null;
  visibility: string | null;
  variant: string | null;
  draft: string | null;
  supported: boolean;
}

/** The resolved entry of `transformLookup(id)`. */
export interface TransformLookupResult {
  transform: string;
  direction: string;
  supported: boolean;
}

// ---- match-side AST --------------------------------------------------------

interface Lit {
  k: "lit";
  cps: number[];
}
interface CharSetEl {
  k: "charset";
  set: SetExpr;
}
interface GroupEl {
  k: "group";
  children: Elem[];
  cap: number | null;
}
interface SeqEl {
  k: "seq";
  children: Elem[];
}
interface RepeatEl {
  k: "repeat";
  child: Elem;
  min: number;
  max: number | null;
}
interface RefEl {
  k: "ref";
  index: number;
}
interface FuncEl {
  k: "func";
  name: string;
  args: Elem[];
}
interface VarRefEl {
  k: "varref";
  name: string;
}

type Elem = Lit | CharSetEl | GroupEl | SeqEl | RepeatEl | RefEl | FuncEl | VarRefEl;

interface Half {
  elements: Elem[];
  ante: number | null;
  post: number | null;
  cursor: number | null;
  cursorOffset: number;
  anchorStart: boolean;
  anchorEnd: boolean;
}

interface Match {
  anteStart: number;
  keyEnd: number;
  postEnd: number;
  caps: Map<number, [number, number]>;
}

type Unit = ["cp", number] | ["ref", number] | ["func", string, Unit[]];

// ---- code point helpers ----------------------------------------------------

const cpLen = (s: string): number => Array.from(s).length;

function codePoints(text: string): number[] {
  return Array.from(text, (ch) => ch.codePointAt(0) as number);
}

function fromCodePoints(cps: number[]): string {
  let out = "";
  const CHUNK = 4096;
  for (let i = 0; i < cps.length; i += CHUNK) {
    out += String.fromCodePoint(...cps.slice(i, i + CHUNK));
  }
  return out;
}

const WS_CHARS = " \t\n\r\f\v\u0085\u200e\u200f\u2028\u2029";
const ws = (c: string | undefined): boolean => c !== undefined && WS_CHARS.includes(c);
const nameStart = (c: string | undefined): boolean => c !== undefined && /\p{L}/u.test(c);
const nameChar = (c: string | undefined): boolean =>
  c !== undefined && /[\p{L}\p{N}_]/u.test(c);

/** A transform-ID name at chars[i]: identifier characters with optional
 * "-" / "/" separators (Hiragana-Katakana, Latin-Greek/UNGEGN). */
function scanName(chars: string[], i: number): string | null {
  if (!nameStart(chars[i])) return null;
  let j = i + 1;
  while (nameChar(chars[j])) j += 1;
  for (;;) {
    const sep = chars[j];
    if (sep !== "-" && sep !== "/") break;
    if (!nameChar(chars[j + 1])) break;
    j += 2;
    while (nameChar(chars[j])) j += 1;
  }
  return chars.slice(i, j).join("");
}

const hasOwn = (obj: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

// ---- the set expression (UnicodeSet ranges + string elements) -------------

/** A compiled UnicodeSet expression: the code-point ranges (a
 * ClassSet) plus the string elements (ICU's UnicodeSet string
 * elements — `{abc}` in a rule set, a multi-code-point alternative).
 * A set element matches one of the string elements (longest first) or
 * one code point from the ranges. */
class SetExpr {
  readonly ranges: ClassSet;
  readonly strings: ReadonlyArray<number[]>;

  constructor(ranges: ClassSet, strings: number[][] = []) {
    this.ranges = ranges;
    const seen = new Set<string>();
    const uniq: number[][] = [];
    for (const s of strings) {
      const key = s.join(",");
      if (!seen.has(key)) {
        seen.add(key);
        uniq.push([...s]);
      }
    }
    uniq.sort((a, b) => b.length - a.length);
    this.strings = uniq;
  }

  static of(set: ClassSet): SetExpr {
    return new SetExpr(set, []);
  }

  static point(cp: number): SetExpr {
    return new SetExpr(new ClassSet([[cp, cp]]), []);
  }

  static empty(): SetExpr {
    return new SetExpr(ClassSet.empty(), []);
  }

  private static same(a: number[], b: number[]): boolean {
    return a.length === b.length && a.every((x, i) => x === b[i]);
  }

  union(other: SetExpr): SetExpr {
    return new SetExpr(this.ranges.union(other.ranges), [...this.strings, ...other.strings]);
  }

  intersect(other: SetExpr): SetExpr {
    return new SetExpr(
      this.ranges.intersect(other.ranges),
      this.strings.filter((s) => other.strings.some((t) => SetExpr.same(t, s))),
    );
  }

  difference(other: SetExpr): SetExpr {
    return new SetExpr(
      this.ranges.difference(other.ranges),
      this.strings.filter((s) => !other.strings.some((t) => SetExpr.same(t, s))),
    );
  }

  complement(): SetExpr {
    return new SetExpr(this.ranges.complement(), [...this.strings]);
  }

  member(cp: number): boolean {
    return this.ranges.member(cp);
  }

  /** Match at pos, forward: the longest string element, else one code
   * point from the ranges. Returns the new position or null. */
  matchForward(cps: number[], pos: number): number | null {
    for (const s of this.strings) {
      const len = s.length;
      if (pos + len <= cps.length) {
        let ok = true;
        for (let k = 0; k < len; k += 1) {
          if (cps[pos + k] !== s[k]) {
            ok = false;
            break;
          }
        }
        if (ok) return pos + len;
      }
    }
    return pos < cps.length && this.ranges.member(cps[pos]) ? pos + 1 : null;
  }

  /** Match before pos, backward (the string's last code point is at
   * pos - 1): the longest string element, else one code point. */
  matchBackward(cps: number[], pos: number): number | null {
    for (const s of this.strings) {
      const len = s.length;
      if (pos >= len) {
        let ok = true;
        for (let k = 0; k < len; k += 1) {
          if (cps[pos - len + k] !== s[k]) {
            ok = false;
            break;
          }
        }
        if (ok) return pos - len;
      }
    }
    return pos > 0 && this.ranges.member(cps[pos - 1]) ? pos - 1 : null;
  }
}

// ---- the element matchers --------------------------------------------------

module Matcher {
  export function forward(
    elements: Elem[],
    cps: number[],
    pos: number,
    caps: Map<number, [number, number]>,
    ether = false,
  ): number | null {
    let p = pos;
    for (const el of elements) {
      switch (el.k) {
        case "lit": {
          const c = el.cps;
          if (p + c.length > cps.length) return null;
          for (let k = 0; k < c.length; k += 1) {
            if (cps[p + k] !== c[k]) return null;
          }
          p += c.length;
          break;
        }
        case "charset": {
          if (p < cps.length) {
            const npos = el.set.matchForward(cps, p);
            if (npos === null) return null;
            p = npos;
          } else if (!(ether && el.set.member(ETHER))) {
            return null;
          }
          break;
        }
        case "seq": {
          const r = forward(el.children, cps, p, caps, ether);
          if (r === null) return null;
          p = r;
          break;
        }
        case "group": {
          const start = p;
          const r = forward(el.children, cps, p, caps, ether);
          if (r === null) return null;
          p = r;
          if (el.cap !== null) caps.set(el.cap, [start, p]);
          break;
        }
        case "repeat": {
          const r = repeatForward(el, cps, p, caps, ether);
          if (r === null) return null;
          p = r;
          break;
        }
        default:
          throw new UnsupportedTransformError("unexpected pattern element");
      }
    }
    return p;
  }

  function repeatForward(
    rep: RepeatEl,
    cps: number[],
    pos: number,
    caps: Map<number, [number, number]>,
    ether: boolean,
  ): number | null {
    let p = pos;
    let count = 0;
    for (;;) {
      if (rep.max !== null && count >= rep.max) break;
      const snap = new Map(caps);
      const r = forward([rep.child], cps, p, caps, ether);
      if (r === null) {
        caps.clear();
        for (const [k, v] of snap) caps.set(k, v);
        break;
      }
      count += 1;
      if (r === p) break;
      p = r;
    }
    return count >= rep.min ? p : null;
  }

  export function backward(
    elements: Elem[],
    cps: number[],
    pos: number,
    caps: Map<number, [number, number]>,
  ): number | null {
    let p = pos;
    for (let i = elements.length - 1; i >= 0; i -= 1) {
      const el = elements[i];
      switch (el.k) {
        case "lit": {
          const c = el.cps;
          const l = c.length;
          if (p < l) return null;
          for (let k = 0; k < l; k += 1) {
            if (cps[p - l + k] !== c[k]) return null;
          }
          p -= l;
          break;
        }
        case "charset": {
          if (p > 0) {
            const npos = el.set.matchBackward(cps, p);
            if (npos === null) return null;
            p = npos;
          } else if (!el.set.member(ETHER)) {
            return null;
          }
          break;
        }
        case "seq": {
          const r = backward(el.children, cps, p, caps);
          if (r === null) return null;
          p = r;
          break;
        }
        case "group": {
          const start = p;
          const r = backward(el.children, cps, p, caps);
          if (r === null) return null;
          p = r;
          if (el.cap !== null) caps.set(el.cap, [p, start]);
          break;
        }
        case "repeat": {
          const r = repeatBackward(el, cps, p, caps);
          if (r === null) return null;
          p = r;
          break;
        }
        default:
          throw new UnsupportedTransformError("unexpected pattern element");
      }
    }
    return p;
  }

  function repeatBackward(
    rep: RepeatEl,
    cps: number[],
    pos: number,
    caps: Map<number, [number, number]>,
  ): number | null {
    let p = pos;
    let count = 0;
    for (;;) {
      if (rep.max !== null && count >= rep.max) break;
      const snap = new Map(caps);
      const r = backward([rep.child], cps, p, caps);
      if (r === null) {
        caps.clear();
        for (const [k, v] of snap) caps.set(k, v);
        break;
      }
      count += 1;
      if (r === p) break;
      p = r;
    }
    return count >= rep.min ? p : null;
  }
}

// ---- the compiled conversion rule -----------------------------------------

class Rule {
  constructor(
    readonly ante: Elem[],
    readonly key: Elem[],
    readonly post: Elem[],
    readonly units: Unit[],
    readonly cursorUnits: number | null,
    readonly cursorOffset: number,
    readonly anchorStart: boolean,
    readonly anchorEnd: boolean,
  ) {}

  /** Does the rule match at pos? Returns a Match or null. */
  match(cps: number[], pos: number): Match | null {
    const caps = new Map<number, [number, number]>();
    const anteStart =
      this.ante.length === 0 ? pos : Matcher.backward(this.ante, cps, pos, caps);
    if (anteStart === null) return null;
    if (this.anchorStart && anteStart !== 0) return null;
    // The key sees the end-of-text aether too (ICU: a set containing
    // $ — or a negated set like $BOUNDARY = [^[:L:][:M:][:N:]] — matches
    // the text boundary in the key, zero-width). rhoella/rhoella#479
    // (fa-fonipa-t-fa test data 2,547/2,547).
    const keyEnd = Matcher.forward(this.key, cps, pos, caps, true);
    if (keyEnd === null) return null;
    let postEnd = keyEnd;
    if (this.post.length !== 0) {
      const r = Matcher.forward(this.post, cps, keyEnd, caps, true);
      if (r === null) return null;
      postEnd = r;
    }
    if (this.anchorEnd && postEnd !== cps.length) return null;
    return { anteStart, keyEnd, postEnd, caps };
  }

  /** Replace the matched key at pos and return [newPos, delta]. */
  apply(cps: number[], pos: number, m: Match): [number, number] {
    const keyStart = pos;
    const keyEnd = m.keyEnd;
    const [out, cursorCp] = this.buildResult(cps, m);
    const delta = out.length - (keyEnd - keyStart);
    cps.splice(keyStart, keyEnd - keyStart, ...out);
    let newStart: number;
    if (this.cursorOffset === 0) {
      newStart = keyStart + (cursorCp ?? out.length);
    } else {
      newStart = this.cursorWithOffset(cps, keyStart, out, cursorCp);
    }
    const limit = cps.length;
    const upper = Math.min(m.postEnd + delta, limit);
    newStart = Math.max(Math.min(newStart, upper), m.anteStart);
    return [newStart, delta];
  }

  private buildResult(cps: number[], m: Match): [number[], number | null] {
    const out: number[] = [];
    let cursorCp: number | null = null;
    for (let idx = 0; idx < this.units.length; idx += 1) {
      if (this.cursorUnits !== null && idx === this.cursorUnits) cursorCp = out.length;
      const unit = this.units[idx];
      if (unit[0] === "cp") {
        out.push(unit[1]);
      } else if (unit[0] === "ref") {
        const span = m.caps.get(unit[1]);
        if (span) {
          for (let k = span[0]; k < span[1]; k += 1) out.push(cps[k]);
        }
      } else {
        const text = expandUnits(cps, m, unit[2]);
        for (const cp of applyFunction(unit[1], text)) out.push(cp);
      }
    }
    if (this.cursorUnits !== null && this.cursorUnits >= this.units.length) {
      cursorCp = out.length;
    }
    return [out, cursorCp];
  }

  private cursorWithOffset(
    cps: number[],
    keyStart: number,
    out: number[],
    cursorCp: number | null,
  ): number {
    const units = this.units.length;
    const pos = (this.cursorUnits ?? units) + this.cursorOffset;
    if (pos < 0) {
      let p = keyStart;
      let n = pos;
      while (n < 0 && p > 0) {
        p -= 1;
        n += 1;
      }
      return p + n;
    }
    if (pos > units) {
      let p = keyStart + out.length;
      let n = pos - units;
      while (n > 0 && p < cps.length) {
        p += 1;
        n -= 1;
      }
      return p + n;
    }
    return keyStart + (cursorCp ?? out.length);
  }
}

function expandUnits(cps: number[], m: Match, units: Unit[]): number[] {
  const out: number[] = [];
  for (const unit of units) {
    if (unit[0] === "cp") out.push(unit[1]);
    else if (unit[0] === "ref") {
      const span = m.caps.get(unit[1]);
      if (span) {
        for (let k = span[0]; k < span[1]; k += 1) out.push(cps[k]);
      }
    }
  }
  return out;
}

// ---- the steps -------------------------------------------------------------

interface Step {
  apply(cps: number[], start: number, limit: number): number;
}

/** A group of conversion rules applied as one scan pass (ICU's
 * TransliterationRuleSet::transliterate): at each position the first
 * matching rule wins; after a replacement the cursor moves as the
 * rule's cursor says and scanning continues. */
class GroupStep implements Step {
  constructor(readonly rules: Rule[]) {}

  apply(cps: number[], start: number, limitIn: number): number {
    let limit = limitIn;
    let pos = start;
    let budget = 16 * (cps.length + 1) + 1024;
    while (pos < limit && budget > 0) {
      budget -= 1;
      let matched = false;
      for (const rule of this.rules) {
        const m = rule.match(cps, pos);
        if (m === null) continue;
        const noProgress =
          m.keyEnd === pos &&
          m.postEnd === pos &&
          rule.ante.length === 0 &&
          rule.units.length === 0;
        if (noProgress) continue;
        const [newPos, delta] = rule.apply(cps, pos, m);
        limit += delta;
        pos = newPos;
        matched = true;
        break;
      }
      if (!matched) pos += 1;
    }
    return limit;
  }
}

/** A step that invokes another transform (a data transform or a
 * predefined op) over the whole text, optionally filtered. */
class InvokeStep implements Step {
  constructor(
    readonly target: [string, string] | null,
    readonly op: PredefOp | null,
    readonly filter: SetExpr | null,
  ) {}

  apply(cps: number[], start: number, limitIn: number): number {
    let limit = limitIn;
    if (this.filter !== null) {
      const filter = this.filter;
      let pos = start;
      for (;;) {
        while (pos < limit && !filter.member(cps[pos])) pos += 1;
        const runStart = pos;
        while (pos < limit && filter.member(cps[pos])) pos += 1;
        const runLimit = pos;
        if (runStart === runLimit) break;
        const newLimit = this.run(cps, runStart, runLimit);
        limit += newLimit - runLimit;
        pos = newLimit;
      }
      return limit;
    }
    return this.run(cps, start, limit);
  }

  private run(cps: number[], start: number, limit: number): number {
    if (this.op !== null) return applyPredef(this.op, cps, start, limit);
    const target = this.target as [string, string];
    const compiled = compiledFor(target[0], target[1]);
    return compiled.applySteps(cps, start, limit);
  }
}

/** The compiled form of one transform in one direction: the global
 * filter and the ordered steps. */
class Compiled {
  constructor(
    readonly transform: string,
    readonly direction: string,
    readonly filter: SetExpr | null,
    readonly steps: Step[],
  ) {}

  applyText(text: string): string {
    const cps = codePoints(text);
    this.apply(cps);
    return fromCodePoints(cps);
  }

  apply(cps: number[]): number[] {
    if (this.filter !== null) {
      const filter = this.filter;
      let pos = 0;
      for (;;) {
        const n = cps.length;
        while (pos < n && !filter.member(cps[pos])) pos += 1;
        const runStart = pos;
        while (pos < n && filter.member(cps[pos])) pos += 1;
        const runLimit = pos;
        if (runStart === runLimit) break;
        pos = this.applySteps(cps, runStart, runLimit);
      }
    } else {
      this.applySteps(cps, 0, cps.length);
    }
    return cps;
  }

  applySteps(cps: number[], start: number, limitIn: number): number {
    let limit = limitIn;
    for (const step of this.steps) {
      limit = step.apply(cps, start, limit);
    }
    return limit;
  }
}

class Unsupported {
  constructor(readonly reason: string) {}
}

// ---- UnicodeSet expressions in rule text ----------------------------------

/** Parses a UnicodeSet expression (`[ ... ]`) of a transform rule
 * against the sealed unicode-properties artifact: ranges, nesting,
 * `^` complement, `&` intersection, `-` difference, `[:name:]` /
 * `\p{...}` / `\P{...}` properties, `\uXXXX` / `\x{...}` / `\xHH`
 * escapes, `$` as the aether U+FFFF, `$var` variable sets and the
 * `{abc}` string elements (a sequence matched as one alternative,
 * longest first beside the single code points). Operates on a
 * character array. */
class SetReader {
  pos: number;

  constructor(
    private chars: string[],
    pos: number,
    private props: Properties,
    private varSet: ((name: string) => SetExpr | null) | null = null,
  ) {
    this.pos = pos;
  }

  /** Parse `[ ... ]` at this.pos; returns [SetExpr, end_pos]. */
  parseBracket(): [SetExpr, number] {
    if (this.chars[this.pos] !== "[") {
      throw new UnsupportedTransformError("expected [");
    }
    if (this.chars[this.pos + 1] === ":") return this.parsePosix();
    this.pos += 1;
    let negate = false;
    if (this.chars[this.pos] === "^") {
      negate = true;
      this.pos += 1;
    }
    let set = this.parseContent("]");
    if (this.chars[this.pos] !== "]") {
      throw new UnsupportedTransformError("unterminated UnicodeSet");
    }
    this.pos += 1;
    if (negate) set = set.complement();
    return [set, this.pos];
  }

  /** Parse `[:name:]` at this.pos; returns [set, end_pos]. */
  private parsePosix(): [SetExpr, number] {
    const save = this.pos;
    this.pos += 1;
    if (this.chars[this.pos] !== ":") {
      throw new UnsupportedTransformError("bad property set");
    }
    this.pos += 1;
    this.skipWs();
    let negate = false;
    if (this.chars[this.pos] === "^") {
      negate = true;
      this.pos += 1;
    }
    let name = "";
    let c: string | undefined;
    while ((c = this.chars[this.pos]) !== undefined) {
      if (c === ":" && this.chars[this.pos + 1] === "]") {
        this.pos += 2;
        return [SetExpr.of(this.props.property(name.trim(), negate)), this.pos];
      }
      name += c;
      this.pos += 1;
    }
    this.pos = save;
    throw new UnsupportedTransformError("unterminated property set");
  }

  /** Parse `\p{...}` / `\P{...}` at this.pos; returns [set, end_pos]. */
  parsePropertyEscape(): [SetExpr, number] {
    if (
      !(
        this.chars[this.pos] === "\\" &&
        (this.chars[this.pos + 1] === "p" || this.chars[this.pos + 1] === "P") &&
        this.chars[this.pos + 2] === "{"
      )
    ) {
      throw new UnsupportedTransformError("bad property escape");
    }
    const negate = this.chars[this.pos + 1] === "P";
    this.pos += 3;
    let name = "";
    let c: string | undefined;
    while ((c = this.chars[this.pos]) !== undefined) {
      if (c === "}") {
        this.pos += 1;
        return [SetExpr.of(this.props.property(name.trim(), negate)), this.pos];
      }
      name += c;
      this.pos += 1;
    }
    throw new UnsupportedTransformError("unterminated property escape");
  }

  private parseContent(stop: string): SetExpr {
    // Accumulate the plain union as raw ranges (a ClassSet normalize
    // per item would be quadratic on the big Han sets); materialize a
    // SetExpr only for the set operators. String elements (`{abc}`)
    // collect beside the ranges.
    let ranges: [number, number][] = [];
    let strings: number[][] = [];
    let pending: number | null = null;
    for (;;) {
      this.skipWs();
      const c = this.chars[this.pos];
      if (c === undefined || c === stop) break;
      if (c === "&") {
        this.pos += 1;
        const cur = new SetExpr(new ClassSet(ranges), strings).intersect(this.parseChunk(stop));
        ranges = cur.ranges.ranges.map((r) => [r[0], r[1]]);
        strings = cur.strings.map((x) => [...x]);
        pending = null;
      } else if (c === "-") {
        if (pending === null && ranges.length === 0 && strings.length === 0) {
          ranges.push([0x2d, 0x2d]);
          this.pos += 1;
          continue;
        }
        const save = this.pos;
        this.pos += 1;
        this.skipWs();
        if (pending !== null && this.peekSingleChar(stop)) {
          const c2 = this.readCharItem(stop);
          if (c2 !== null) {
            const lo = Math.min(pending, c2);
            const hi = Math.max(pending, c2);
            ranges.push([lo, hi]);
            pending = null;
            continue;
          }
        }
        this.pos = save + 1;
        this.skipWs();
        if (this.pos >= this.chars.length || this.chars[this.pos] === stop) {
          ranges.push([0x2d, 0x2d]);
          continue;
        }
        const cur = new SetExpr(new ClassSet(ranges), strings).difference(this.parseChunk(stop));
        ranges = cur.ranges.ranges.map((r) => [r[0], r[1]]);
        strings = cur.strings.map((x) => [...x]);
        pending = null;
      } else {
        const [set, single] = this.parseItem(stop);
        for (const r of set.ranges.ranges) ranges.push([r[0], r[1]]);
        for (const str of set.strings) strings.push([...str]);
        pending = single;
      }
    }
    return new SetExpr(new ClassSet(ranges), strings);
  }

  private parseChunk(stop: string): SetExpr {
    this.skipWs();
    if (this.pos >= this.chars.length || this.chars[this.pos] === stop) {
      throw new UnsupportedTransformError("missing set operand");
    }
    const [set] = this.parseItem(stop);
    return set;
  }

  private parseItem(_stop: string): [SetExpr, number | null] {
    const c = this.chars[this.pos];
    if (c === "[") {
      const [set] = this.parseBracket();
      return [set, null];
    }
    if (c === "\\") {
      if (this.chars[this.pos + 1] === "p" || this.chars[this.pos + 1] === "P") {
        const [set] = this.parsePropertyEscape();
        return [set, null];
      }
      const cp = this.readEscape();
      return [SetExpr.point(cp), cp];
    }
    if (c === "$") {
      if (nameStart(this.chars[this.pos + 1])) {
        this.pos += 1;
        const start = this.pos;
        this.pos += 1;
        while (nameChar(this.chars[this.pos])) this.pos += 1;
        const name = this.chars.slice(start, this.pos).join("");
        const set = this.varSet ? this.varSet(name) : null;
        if (!set) {
          throw new UnsupportedTransformError(`undefined variable $${name} in a set`);
        }
        return [set, null];
      }
      this.pos += 1;
      return [SetExpr.point(ETHER), ETHER];
    }
    if (c === "{") {
      return [this.parseStringElement(), null];
    }
    if (c === "]") {
      throw new UnsupportedTransformError("unexpected ] in UnicodeSet");
    }
    const cp = this.readCharItem(null);
    if (cp === null) {
      throw new UnsupportedTransformError(`unexpected ${JSON.stringify(c)} in UnicodeSet`);
    }
    return [SetExpr.point(cp), cp];
  }

  /** A UnicodeSet string element at this.pos: `{...}` — a sequence of
   * code points matched as one alternative (ICU's string elements,
   * e.g. {\u0535\u054e}; escapes allowed). */
  private parseStringElement(): SetExpr {
    this.pos += 1;
    const cps: number[] = [];
    for (;;) {
      const c = this.chars[this.pos];
      if (c === undefined) {
        throw new UnsupportedTransformError("unterminated string element");
      }
      if (c === "}") {
        this.pos += 1;
        break;
      }
      if (c === "\\") {
        cps.push(this.readEscape());
      } else {
        cps.push(c.codePointAt(0) as number);
        this.pos += 1;
      }
    }
    if (cps.length === 0) {
      throw new UnsupportedTransformError("empty string element");
    }
    return new SetExpr(ClassSet.empty(), [cps]);
  }

  /** True if a single-character item is next (else false). */
  private peekSingleChar(stop: string): boolean {
    const c = this.chars[this.pos];
    if (
      c === undefined ||
      c === stop ||
      c === "]" ||
      c === "&" ||
      c === "-" ||
      c === "[" ||
      c === "{"
    ) {
      return false;
    }
    if (c === "\\" && (this.chars[this.pos + 1] === "p" || this.chars[this.pos + 1] === "P")) {
      return false;
    }
    if (c === "$" && nameStart(this.chars[this.pos + 1])) return false;
    return true;
  }

  private readCharItem(_stop: string | null): number | null {
    const c = this.chars[this.pos];
    if (c === "\\") {
      if (this.chars[this.pos + 1] === "p" || this.chars[this.pos + 1] === "P") return null;
      return this.readEscape();
    }
    if (c === "$" && !nameStart(this.chars[this.pos + 1])) {
      this.pos += 1;
      return ETHER;
    }
    if (c === undefined) return null;
    this.pos += 1;
    return c.codePointAt(0) as number;
  }

  private readEscape(): number {
    const c = this.chars[this.pos + 1];
    if (c === undefined) throw new UnsupportedTransformError("trailing backslash");
    switch (c) {
      case "u": {
        const hex = this.chars.slice(this.pos + 2, this.pos + 6).join("");
        if (!/^[0-9A-Fa-f]{4}$/.test(hex)) {
          throw new UnsupportedTransformError("bad \\u escape");
        }
        this.pos += 6;
        return parseInt(hex, 16);
      }
      case "U": {
        const hex = this.chars.slice(this.pos + 2, this.pos + 10).join("");
        if (!/^[0-9A-Fa-f]{8}$/.test(hex)) {
          throw new UnsupportedTransformError("bad \\U escape");
        }
        this.pos += 10;
        return parseInt(hex, 16);
      }
      case "x": {
        if (this.chars[this.pos + 2] === "{") {
          let j = this.pos + 3;
          let hex = "";
          let ch: string | undefined;
          while ((ch = this.chars[j]) !== undefined && ch !== "}") {
            hex += ch;
            j += 1;
          }
          if (!(this.chars[j] === "}" && /^[0-9A-Fa-f]{1,6}$/.test(hex))) {
            throw new UnsupportedTransformError("bad \\x escape");
          }
          this.pos = j + 1;
          return parseInt(hex, 16);
        }
        const hex = this.chars.slice(this.pos + 2, this.pos + 4).join("");
        if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
          throw new UnsupportedTransformError("bad \\x escape");
        }
        this.pos += 4;
        return parseInt(hex, 16);
      }
      case "c": {
        const ch = this.chars[this.pos + 2];
        if (ch === undefined) throw new UnsupportedTransformError("bad \\c escape");
        this.pos += 3;
        return (ch.toUpperCase().codePointAt(0) as number) - 64;
      }
      case "t":
        this.pos += 2;
        return 0x09;
      case "n":
        this.pos += 2;
        return 0x0a;
      case "r":
        this.pos += 2;
        return 0x0d;
      default:
        this.pos += 2;
        return c.codePointAt(0) as number;
    }
  }

  private skipWs(): void {
    while (ws(this.chars[this.pos])) this.pos += 1;
  }
}

// ---- pattern half parser ---------------------------------------------------

/** Parses one side of a conversion rule (or a variable definition's
 * right side) into the element list plus the `{`/`}` context marks,
 * the `|` cursor, the `@` cursor offset and the anchors. */
class HalfReader {
  defining: string | null = null;
  private dotSetCache: SetExpr | null = null;

  constructor(
    private props: Properties,
    private variables: Record<string, Elem[]>,
    private captureCounter: { n: number },
  ) {}

  parse(text: string): Half {
    return this.parseChars(Array.from(text));
  }

  private parseChars(chars: string[]): Half {
    const elements: Elem[] = [];
    let ante: number | null = null;
    let post: number | null = null;
    let cursor: number | null = null;
    let cursorOffset = 0;
    let cursorOffsetPos = 0;
    let anchorStart = false;
    let anchorEnd = false;
    let i = 0;
    const n = chars.length;
    while (i < n) {
      const ch = chars[i];
      if (ws(ch)) {
        i += 1;
        continue;
      }
      if (ch === "\\") {
        if (chars[i + 1] === "p" || chars[i + 1] === "P") {
          const reader = new SetReader(chars, i, this.props, this.varSetProc());
          const [set, ni] = reader.parsePropertyEscape();
          elements.push({ k: "charset", set });
          i = ni;
        } else {
          const [cp, ni] = this.readEscape(chars, i);
          elements.push({ k: "lit", cps: [cp] });
          i = ni;
        }
      } else if (ch === "'") {
        const [str, ni] = this.readQuoted(chars, i);
        i = ni;
        if (str.length > 0) elements.push({ k: "lit", cps: codePoints(str) });
      } else if (ch === "[") {
        const [set, ni] = new SetReader(chars, i, this.props, this.varSetProc()).parseBracket();
        elements.push({ k: "charset", set });
        i = ni;
      } else if (ch === "(") {
        this.captureCounter.n += 1;
        const cap = this.captureCounter.n;
        const close = this.matchingParen(chars, i + 1);
        if (close === null) throw new UnsupportedTransformError("unclosed ( in rule");
        const inner = this.parseChars(chars.slice(i + 1, close));
        if (
          inner.ante !== null ||
          inner.post !== null ||
          inner.cursor !== null ||
          inner.anchorStart ||
          inner.anchorEnd ||
          inner.cursorOffset !== 0
        ) {
          throw new UnsupportedTransformError("context markers inside a group");
        }
        elements.push({ k: "group", children: inner.elements, cap });
        i = close + 1;
      } else if (ch === ")") {
        throw new UnsupportedTransformError("unmatched ) in rule");
      } else if (ch === "$") {
        const nxt = chars[i + 1];
        if (nxt !== undefined && /[1-9]/.test(nxt)) {
          let j = i + 1;
          while (chars[j] !== undefined && /[0-9]/.test(chars[j])) j += 1;
          elements.push({ k: "ref", index: parseInt(chars.slice(i + 1, j).join(""), 10) });
          i = j;
        } else if (nameStart(nxt)) {
          let j = i + 2;
          while (nameChar(chars[j])) j += 1;
          const name = chars.slice(i + 1, j).join("");
          if (hasOwn(this.variables, name)) {
            elements.push({ k: "seq", children: this.variables[name] });
          } else if (this.defining !== null && this.defining === name && !definedPlaceholder(elements)) {
            elements.push({ k: "varref", name });
          } else {
            throw new UnsupportedTransformError(`undefined variable $${name}`);
          }
          i = j;
        } else {
          anchorEnd = true;
          i += 1;
        }
      } else if (ch === "&") {
        const [fn, ni] = this.readFunction(chars, i);
        elements.push(fn);
        i = ni;
      } else if (ch === ".") {
        elements.push({ k: "charset", set: this.dotSet() });
        i += 1;
      } else if (ch === "*" || ch === "+" || ch === "?") {
        if (elements.length === 0) {
          throw new UnsupportedTransformError("misplaced quantifier");
        }
        const atom = elements.pop() as Elem;
        const [min, max]: [number, number | null] =
          ch === "*" ? [0, null] : ch === "+" ? [1, null] : [0, 1];
        elements.push({ k: "repeat", child: atom, min, max });
        i += 1;
      } else if (ch === "{") {
        if (ante !== null) throw new UnsupportedTransformError("multiple before contexts");
        ante = elements.length;
        i += 1;
      } else if (ch === "}") {
        post = elements.length;
        i += 1;
      } else if (ch === "|") {
        cursor = elements.length;
        i += 1;
      } else if (ch === "@") {
        if (cursorOffset < 0) {
          if (elements.length !== 0) throw new UnsupportedTransformError("misplaced @");
          cursorOffset -= 1;
        } else if (cursorOffset > 0) {
          if (!(elements.length === cursorOffsetPos && cursor === null)) {
            throw new UnsupportedTransformError("misplaced @");
          }
          cursorOffset += 1;
        } else if (cursor === 0 && elements.length === 0) {
          cursorOffset = -1;
        } else if (cursor === null) {
          cursorOffsetPos = elements.length;
          cursorOffset = 1;
        } else {
          throw new UnsupportedTransformError("misplaced @");
        }
        i += 1;
      } else if (ch === "^") {
        if (!(elements.length === 0 && !anchorStart)) {
          throw new UnsupportedTransformError("misplaced ^");
        }
        anchorStart = true;
        i += 1;
      } else {
        elements.push({ k: "lit", cps: [ch.codePointAt(0) as number] });
        i += 1;
      }
    }
    return { elements, ante, post, cursor, cursorOffset, anchorStart, anchorEnd };
  }

  private varSetProc(): ((name: string) => SetExpr | null) | null {
    if (Object.keys(this.variables).length === 0) return null;
    return (name: string): SetExpr | null => {
      if (!hasOwn(this.variables, name)) return null;
      return charSetOf(this.variables[name]);
    };
  }

  private dotSet(): SetExpr {
    if (this.dotSetCache === null) {
      const reader = new SetReader(
        Array.from("[^[:Zp:][:Zl:]\\r\\n$]"),
        0,
        this.props,
        null,
      );
      const [set] = reader.parseBracket();
      this.dotSetCache = set;
    }
    return this.dotSetCache;
  }

  private matchingParen(chars: string[], start: number): number | null {
    let depth = 1;
    let i = start;
    const n = chars.length;
    while (i < n) {
      const c = chars[i];
      if (c === "\\") {
        i += 2;
        continue;
      } else if (c === "'") {
        const [, ni] = this.readQuoted(chars, i);
        i = ni;
        continue;
      } else if (c === "[") {
        // A set in the scan may reference a variable: resolve it with
        // the half's variable table so the bracket balances.
        const [, ni] = new SetReader(chars, i, this.props, this.varSetProc()).parseBracket();
        i = ni;
        continue;
      } else if (c === "(") {
        depth += 1;
      } else if (c === ")") {
        depth -= 1;
        if (depth === 0) return i;
      }
      i += 1;
    }
    return null;
  }

  private readQuoted(chars: string[], i: number): [string, number] {
    if (chars[i + 1] === "'") return ["'", i + 2];
    let out = "";
    let j = i + 1;
    const n = chars.length;
    for (;;) {
      let k = j;
      while (k < n && chars[k] !== "'") k += 1;
      if (k >= n) throw new UnsupportedTransformError("unterminated quote");
      out += chars.slice(j, k).join("");
      if (chars[k + 1] === "'") {
        out += "'";
        j = k + 2;
      } else {
        return [out, k + 1];
      }
    }
  }

  private readEscape(chars: string[], i: number): [number, number] {
    const c = chars[i + 1];
    if (c === undefined) throw new UnsupportedTransformError("trailing backslash");
    switch (c) {
      case "u": {
        const hex = chars.slice(i + 2, i + 6).join("");
        if (!/^[0-9A-Fa-f]{4}$/.test(hex)) {
          throw new UnsupportedTransformError("bad \\u escape");
        }
        return [parseInt(hex, 16), i + 6];
      }
      case "U": {
        const hex = chars.slice(i + 2, i + 10).join("");
        if (!/^[0-9A-Fa-f]{8}$/.test(hex)) {
          throw new UnsupportedTransformError("bad \\U escape");
        }
        return [parseInt(hex, 16), i + 10];
      }
      case "x": {
        if (chars[i + 2] === "{") {
          let j = i + 3;
          let hex = "";
          let ch: string | undefined;
          while ((ch = chars[j]) !== undefined && ch !== "}") {
            hex += ch;
            j += 1;
          }
          if (!(chars[j] === "}" && /^[0-9A-Fa-f]{1,6}$/.test(hex))) {
            throw new UnsupportedTransformError("bad \\x escape");
          }
          return [parseInt(hex, 16), j + 1];
        }
        const hex = chars.slice(i + 2, i + 4).join("");
        if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
          throw new UnsupportedTransformError("bad \\x escape");
        }
        return [parseInt(hex, 16), i + 4];
      }
      case "c": {
        const ch = chars[i + 2];
        if (ch === undefined) throw new UnsupportedTransformError("bad \\c escape");
        return [(ch.toUpperCase().codePointAt(0) as number) - 64, i + 3];
      }
      case "t":
        return [0x09, i + 2];
      case "n":
        return [0x0a, i + 2];
      case "r":
        return [0x0d, i + 2];
      default:
        return [c.codePointAt(0) as number, i + 2];
    }
  }

  /** &Name(args): a transform applied to the captured text. */
  private readFunction(chars: string[], i: number): [FuncEl, number] {
    let j = i + 1;
    while (ws(chars[j])) j += 1;
    const name = scanName(chars, j);
    if (name === null) throw new UnsupportedTransformError("malformed function call");
    j += cpLen(name);
    while (ws(chars[j])) j += 1;
    if (chars[j] !== "(") {
      throw new UnsupportedTransformError(`function call without ( : ${name}`);
    }
    const close = this.matchingParen(chars, j + 1);
    if (close === null) throw new UnsupportedTransformError("unclosed function call");
    const args = this.parseChars(chars.slice(j + 1, close));
    if (
      args.ante !== null ||
      args.post !== null ||
      args.cursor !== null ||
      args.anchorStart ||
      args.anchorEnd ||
      args.cursorOffset !== 0
    ) {
      throw new UnsupportedTransformError("context markers inside a function call");
    }
    return [{ k: "func", name, args: args.elements }, close + 1];
  }
}

function definedPlaceholder(elements: Elem[]): boolean {
  return elements.some((el) => el.k === "varref");
}

function charSetOf(elements: Elem[]): SetExpr {
  let acc = SetExpr.empty();
  for (const el of elements) {
    if (el.k === "lit") {
      if (el.cps.length === 1) {
        acc = acc.union(SetExpr.point(el.cps[0]));
      } else {
        throw new UnsupportedTransformError(
          "a multi-character variable cannot be used inside a set",
        );
      }
    } else if (el.k === "charset") {
      acc = acc.union(el.set);
    } else if (el.k === "seq" || el.k === "group") {
      acc = acc.union(charSetOf(el.children));
    } else if (el.k === "repeat") {
      acc = acc.union(charSetOf([el.child]));
    } else {
      throw new UnsupportedTransformError(
        "a variable of this shape cannot be used inside a set",
      );
    }
  }
  return acc;
}

// ---- the rule compiler -----------------------------------------------------

type OpKind = "define" | "forward" | "backward" | "both";

/** Compiles one transform's rule text for one direction into the steps
 * and the global filter (ICU's TransliteratorParser for a
 * RuleBasedTransliterator). */
class RuleCompiler {
  filter: SetExpr | null = null;
  steps: Step[] = [];
  private direction: "forward" | "reverse";
  private stack: [string, string][];
  private variables: Record<string, Elem[]> = {};
  private rules: Rule[] = [];
  private captureCounter = { n: 0 };
  private half: HalfReader;

  constructor(
    artifact: TransformsArtifact,
    private props: Properties,
    direction: string,
    stack: [string, string][],
  ) {
    void artifact;
    this.direction = direction === "forward" ? "forward" : "reverse";
    this.stack = stack;
    this.half = new HalfReader(props, this.variables, this.captureCounter);
  }

  compile(ruleText: string): this {
    eachStatement(Array.from(ruleText), (stmt) => {
      try {
        if (stmt.startsWith("::")) {
          this.flush();
          this.handleIdRule(stmt.slice(2).trim());
        } else {
          const op = RuleCompiler.findOperator(stmt);
          if (op === null) throw new UnsupportedTransformError("rule without an operator");
          const [opPos, opLen, kind] = op;
          if (kind === "define") this.handleVariableDef(stmt, opPos, opLen);
          else this.handleConversion(stmt, opPos, opLen, kind);
        }
      } catch (e) {
        if (e instanceof UnsupportedTransformError) {
          const preview = Array.from(stmt).slice(0, 90).join("");
          throw new UnsupportedTransformError(
            `${e.message} (rule: ${JSON.stringify(preview)})`,
          );
        }
        throw e;
      }
    });
    this.flush();
    if (this.direction === "reverse") this.steps.reverse();
    return this;
  }

  /** The top-level operator of a rule statement: `=`, `→`/`←`/`↔`,
   * the ASCII forms `>`, `<`, `<>`, at depth 0 outside quotes, sets
   * and escapes. Returns [char_index, length, kind]. */
  static findOperator(s: string): [number, number, OpKind] | null {
    const chars = Array.from(s);
    let i = 0;
    const n = chars.length;
    let depth = 0;
    let quote: string | null = null;
    while (i < n) {
      const c = chars[i];
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (quote !== null) {
        if (c === quote) quote = null;
        i += 1;
        continue;
      }
      if (c === "'") {
        if (depth === 0) quote = c;
        i += 1;
      } else if (c === "[") {
        depth += 1;
        i += 1;
      } else if (c === "]") {
        depth = Math.max(depth - 1, 0);
        i += 1;
      } else if (
        c === "=" ||
        c === ">" ||
        c === "<" ||
        c === "→" ||
        c === "←" ||
        c === "↔"
      ) {
        if (depth === 0) {
          if (c === "<" && chars[i + 1] === ">") return [i, 2, "both"];
          const kind: OpKind =
            c === "="
              ? "define"
              : c === ">" || c === "→"
                ? "forward"
                : c === "<" || c === "←"
                  ? "backward"
                  : "both";
          return [i, 1, kind];
        }
        i += 1;
      } else {
        i += 1;
      }
    }
    return null;
  }

  private flush(): void {
    if (this.rules.length === 0) return;
    this.steps.push(new GroupStep(this.rules));
    this.rules = [];
  }

  private handleVariableDef(stmt: string, opPos: number, opLen: number): void {
    const chars = Array.from(stmt);
    const lhs = chars.slice(0, opPos).join("").trim();
    const rhs = chars.slice(opPos + opLen).join("").trim();
    const m = /^\$(\p{L}[\p{L}\p{N}_]*)$/u.exec(lhs);
    if (m === null) {
      throw new UnsupportedTransformError(`malformed variable definition ${JSON.stringify(lhs)}`);
    }
    const name = m[1];
    this.half.defining = name;
    this.captureCounter.n = 0;
    const value = this.half.parse(rhs);
    this.half.defining = null;
    if (
      value.ante !== null ||
      value.post !== null ||
      value.cursor !== null ||
      value.anchorStart ||
      value.anchorEnd ||
      value.cursorOffset !== 0
    ) {
      throw new UnsupportedTransformError(`context markers in the definition of $${name}`);
    }
    this.variables[name] = value.elements;
  }

  private handleConversion(
    stmt: string,
    opPos: number,
    opLen: number,
    kind: OpKind,
  ): void {
    const active =
      this.direction === "forward"
        ? kind === "forward" || kind === "both"
        : kind === "backward" || kind === "both";
    if (!active) return;
    const chars = Array.from(stmt);
    const lhsText = chars.slice(0, opPos).join("");
    const rhsText = chars.slice(opPos + opLen).join("");
    this.captureCounter.n = 0;
    this.half.defining = null;
    let lhs = this.half.parse(lhsText);
    let rhs = this.half.parse(rhsText);
    if (this.direction === "reverse") {
      const t = lhs;
      lhs = rhs;
      rhs = t;
    }
    if (kind === "both") {
      rhs = stripContext(rhs);
      lhs = clearCursor(lhs);
    }
    if (rhs.ante !== null || rhs.post !== null || rhs.anchorStart || rhs.anchorEnd) {
      throw new UnsupportedTransformError("context or anchor on the result side");
    }
    if (lhs.cursor !== null) {
      throw new UnsupportedTransformError("cursor on the input side");
    }
    const a = lhs.ante ?? 0;
    const b = lhs.post ?? lhs.elements.length;
    if (b < a) throw new UnsupportedTransformError("misplaced context braces");
    const ante = lhs.elements.slice(0, a);
    const key = lhs.elements.slice(a, b);
    const post = lhs.elements.slice(b);
    const ra = rhs.ante ?? 0;
    const rb = rhs.post ?? rhs.elements.length;
    const resElements = rhs.elements.slice(ra, rb);
    const cursorIndex = rhs.cursor !== null ? Math.max(rhs.cursor - ra, 0) : null;
    if (cursorIndex !== null && cursorIndex > resElements.length) {
      throw new UnsupportedTransformError("cursor outside the result text");
    }
    const units = flattenOutput(resElements);
    const cursorUnits =
      cursorIndex !== null ? flattenOutput(resElements.slice(0, cursorIndex)).length : null;
    validateRefs(ante, key, post, units, this.captureCounter.n);
    this.rules.push(
      new Rule(
        ante,
        key,
        post,
        units,
        cursorUnits,
        rhs.cursorOffset,
        lhs.anchorStart,
        lhs.anchorEnd,
      ),
    );
  }

  /** A `::` statement: a transform invocation or a global filter. */
  private handleIdRule(text: string): void {
    const chars = Array.from(text);
    const spec = this.parseSingleId(chars);
    if (spec !== "not_single") {
      if (spec === null) return;
      this.steps.push(
        stepFor(spec.name, spec.filter, { inverse: spec.inverse, stack: this.stack }),
      );
      return;
    }
    const gf = this.parseGlobalFilter(chars);
    if (gf === null) {
      throw new UnsupportedTransformError(`unparseable transform rule :: ${JSON.stringify(text)}`);
    }
    const [set, withParens] = gf;
    const applies = (this.direction === "forward") === (withParens === 0);
    if (!applies) return;
    if (this.filter !== null) {
      throw new UnsupportedTransformError("multiple global filters");
    }
    this.filter = set;
  }

  private parseGlobalFilter(chars: string[]): [SetExpr, number] | null {
    let i = 0;
    while (ws(chars[i])) i += 1;
    let withParens = 0;
    if (chars[i] === "(") {
      withParens = 1;
      i += 1;
      while (ws(chars[i])) i += 1;
    }
    if (chars[i] !== "[") return null;
    const [set, pos] = new SetReader(chars, i, this.props, null).parseBracket();
    let rest = chars.slice(pos).join("").trim();
    if (withParens === 1) {
      if (rest !== ")") return null;
      rest = "";
    }
    if (rest !== "") return null;
    return [set, withParens];
  }

  /** Parse the ID part of a `::` rule into {name, filter, inverse},
   * null (no active part in this direction), or "not_single". */
  private parseSingleId(
    chars: string[],
  ): { name: string; filter: SetExpr | null; inverse: boolean } | null | "not_single" {
    let i = 0;
    const n = chars.length;
    const skip = (): void => {
      while (ws(chars[i])) i += 1;
    };
    skip();
    let f0: SetExpr | null = null;
    if (chars[i] === "[") {
      const [s, ni] = new SetReader(chars, i, this.props, null).parseBracket();
      f0 = s;
      i = ni;
      skip();
    }
    let sawParen = false;
    let specsA: { name: string; filter: SetExpr | null } | null = null;
    let specsB: { name: string; filter: SetExpr | null } | null = null;
    if (chars[i] === "(") {
      sawParen = true;
      i += 1;
      skip();
      let f1: SetExpr | null = null;
      if (chars[i] === "[") {
        const [s, ni] = new SetReader(chars, i, this.props, null).parseBracket();
        f1 = s;
        i = ni;
        skip();
      }
      const name1 = scanName(chars, i);
      if (name1 !== null) i += cpLen(name1);
      skip();
      if (chars[i] !== ")") return "not_single";
      i += 1;
      if (name1 === null) {
        // `:: ([set])` is the inverse global filter; `:: [set] ()` is invalid
        if (f1 !== null || f0 !== null) return "not_single";
        specsB = null; // `:: ()` — the null transform
      } else {
        specsB = { name: name1, filter: f1 };
      }
    } else {
      const name0 = scanName(chars, i);
      if (name0 === null) return "not_single";
      i += cpLen(name0);
      specsA = { name: name0, filter: f0 };
      skip();
      if (chars[i] === "(") {
        sawParen = true;
        i += 1;
        skip();
        let f1: SetExpr | null = null;
        if (chars[i] === "[") {
          const [s, ni] = new SetReader(chars, i, this.props, null).parseBracket();
          f1 = s;
          i = ni;
          skip();
        }
        const name1 = scanName(chars, i);
        if (name1 !== null) i += cpLen(name1);
        skip();
        if (chars[i] !== ")") return "not_single";
        i += 1;
        specsB = name1 !== null ? { name: name1, filter: f1 } : null;
      }
    }
    skip();
    if (i < n) {
      throw new UnsupportedTransformError(
        `trailing text in transform rule :: ${JSON.stringify(chars.join(""))}`,
      );
    }
    if (this.direction === "forward") {
      return specsA ? { name: specsA.name, filter: specsA.filter, inverse: false } : null;
    }
    if (sawParen) {
      return specsB ? { name: specsB.name, filter: specsB.filter, inverse: false } : null;
    }
    return { name: specsA!.name, filter: specsA!.filter, inverse: true };
  }
}

function stripContext(half: Half): Half {
  const a = half.ante ?? 0;
  const b = half.post ?? half.elements.length;
  const elems = half.elements.slice(a, b);
  const cursor = half.cursor !== null ? half.cursor - a : null;
  return {
    elements: elems,
    ante: null,
    post: null,
    cursor,
    cursorOffset: half.cursorOffset,
    anchorStart: false,
    anchorEnd: false,
  };
}

function clearCursor(half: Half): Half {
  return {
    elements: half.elements,
    ante: half.ante,
    post: half.post,
    cursor: null,
    cursorOffset: 0,
    anchorStart: half.anchorStart,
    anchorEnd: half.anchorEnd,
  };
}

function flattenOutput(elements: Elem[]): Unit[] {
  const units: Unit[] = [];
  for (const el of elements) {
    if (el.k === "lit") {
      for (const cp of el.cps) units.push(["cp", cp]);
    } else if (el.k === "seq") {
      for (const u of flattenOutput(el.children)) units.push(u);
    } else if (el.k === "ref") {
      units.push(["ref", el.index]);
    } else if (el.k === "func") {
      units.push(["func", el.name, flattenOutput(el.args)]);
    } else if (el.k === "varref") {
      throw new UnsupportedTransformError("a variable cannot be defined recursively");
    } else {
      throw new UnsupportedTransformError(`a ${el.k} element is not allowed in a result`);
    }
  }
  return units;
}

function collectRefs(el: Elem): number[] {
  if (el.k === "lit" || el.k === "charset") return [];
  if (el.k === "seq" || el.k === "group") return el.children.flatMap((c) => collectRefs(c));
  if (el.k === "repeat") return collectRefs(el.child);
  if (el.k === "ref") return [el.index];
  return [];
}

function collectUnitRefs(units: Unit[]): number[] {
  const refs: number[] = [];
  for (const u of units) {
    if (u[0] === "ref") refs.push(u[1]);
    else if (u[0] === "func") refs.push(...collectUnitRefs(u[2]));
  }
  return refs;
}

function validateRefs(
  ante: Elem[],
  key: Elem[],
  post: Elem[],
  units: Unit[],
  max: number,
): void {
  const refs: number[] = [];
  for (const el of [...ante, ...key, ...post]) refs.push(...collectRefs(el));
  refs.push(...collectUnitRefs(units));
  for (const n of refs) {
    if (n < 1 || n > max) {
      throw new UnsupportedTransformError(`segment reference $${n} has no capture`);
    }
  }
}

type StmtHandler = (stmt: string) => void;

/** `;`-terminated statements; `#` starts a comment to the end of the
 * line outside quotes and sets. */
function eachStatement(chars: string[], yieldFn: StmtHandler): void {
  let buf = "";
  let i = 0;
  const n = chars.length;
  let depth = 0;
  let quote: string | null = null;
  while (i < n) {
    const c = chars[i];
    // Inside a quoted literal nothing is an escape (a quote is closed
    // only by the next quote, and `''` toggles closed and open again)
    // — so a backslash there is an ordinary character ('\' is the
    // one-character string "\").
    if (quote !== null) {
      buf += c;
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "\\" && i + 1 < n) {
      buf += c + chars[i + 1];
      i += 2;
      continue;
    }
    if (c === "'" && depth === 0) {
      quote = c;
      buf += c;
      i += 1;
      continue;
    }
    if (c === "#" && depth === 0) {
      while (i < n && chars[i] !== "\n") i += 1;
      continue;
    }
    if (c === "[") depth += 1;
    else if (c === "]") depth = Math.max(depth - 1, 0);
    if (c === ";" && depth === 0) {
      const s = buf.trim();
      if (s !== "") yieldFn(s);
      buf = "";
      i += 1;
      continue;
    }
    buf += c;
    i += 1;
  }
  const s = buf.trim();
  if (s !== "") yieldFn(s);
}

// ---- the fullwidth/halfwidth builtin maps ----------------------------------

const HALFWIDTH_TO_FULLWIDTH: Map<number, number[]> = (() => {
  const m = new Map<number, number[]>();
  m.set(0x20, [0x3000]);
  for (let c = 0x21; c <= 0x7e; c += 1) m.set(c, [c + 0xfee0]);
  for (let c = 0xff61; c <= 0xffdc; c += 1) {
    m.set(c, codePoints(String.fromCodePoint(c).normalize("NFKC")));
  }
  for (let c = 0xffe8; c <= 0xffee; c += 1) {
    m.set(c, codePoints(String.fromCodePoint(c).normalize("NFKC")));
  }
  const symbols: [number, number][] = [
    [0xa2, 0xffe0],
    [0xa3, 0xffe1],
    [0xa5, 0xffe5],
    [0xa6, 0xffe4],
    [0xac, 0xffe2],
    [0xaf, 0xffe3],
    [0x20a9, 0xffe6],
  ];
  for (const [k, v] of symbols) m.set(k, [v]);
  return m;
})();

const FULLWIDTH_TO_HALFWIDTH: Map<number, number> = (() => {
  const rev = new Map<number, number>();
  for (const [hw, full] of HALFWIDTH_TO_FULLWIDTH) {
    if (full.length === 1 && !rev.has(full[0])) rev.set(full[0], hw);
  }
  return rev;
})();

// ---- engine state and caches ----------------------------------------------

function memo<T>(key: string, loader: () => T): T {
  const cache = Context.transforms;
  if (cache.has(key)) return cache.get(key) as T;
  const value = loader();
  cache.set(key, value);
  return value;
}

function artifact(): TransformsArtifact {
  return Cldr.transforms() as unknown as TransformsArtifact;
}

function recordIndex(): Record<string, TransformRecord> {
  return memo("records", () => {
    const h: Record<string, TransformRecord> = {};
    for (const r of artifact().transforms) h[r.id] = r;
    return h;
  });
}

function unicodeProperties(): Properties {
  return memo("properties", () => {
    return new Properties(Cldr.unicodeProperties() as unknown as UnicodePropertiesArtifact, "transforms");
  });
}

function ciAliases(): Record<string, AliasEntry> {
  return memo("ci", () => {
    const h: Record<string, AliasEntry> = {};
    const al = artifact().aliases ?? {};
    for (const [k, v] of Object.entries(al)) {
      const lk = k.toLowerCase();
      if (!hasOwn(h, lk)) h[lk] = v;
    }
    return h;
  });
}

/** CLDR script-name aliases in an id: Hira-Latin → Hiragana-Latin,
 * Hani-Latn → Han-Latin, Kana-Latin → Katakana-Latin. */
function normalizeScriptId(key: string): string | null {
  const slash = key.indexOf("/");
  const base = slash >= 0 ? key.slice(0, slash) : key;
  const variant = slash >= 0 ? key.slice(slash + 1) : null;
  const parts = base.split("-");
  if (parts.length < 1 || parts.length > 2) return null;
  if (!parts.every((p) => /^[A-Za-z]+$/.test(p))) return null;
  const up = Cldr.unicodeProperties() as unknown as UnicodePropertiesArtifact;
  const aliases = up.value_aliases?.Script ?? {};
  const norm = parts.map((p) => (hasOwn(aliases, p) ? aliases[p] : p));
  if (norm.every((p, idx) => p === parts[idx])) return null;
  return norm.join("-") + (variant !== null ? `/${variant}` : "");
}

function aliasLookup(key: string): AliasEntry | null {
  const al = artifact().aliases ?? {};
  if (hasOwn(al, key)) return al[key];
  const norm = normalizeScriptId(key);
  if (norm !== null && hasOwn(al, norm)) return al[norm];
  const ci = ciAliases();
  const lower = key.toLowerCase();
  if (hasOwn(ci, lower)) return ci[lower];
  if (norm !== null) {
    const nl = norm.toLowerCase();
    if (hasOwn(ci, nl)) return ci[nl];
  }
  return null;
}

function predefOp(name: string): PredefOp | null {
  const n = String(name).toLowerCase();
  if (hasOwn(PREDEFINED, n)) return PREDEFINED[n];
  if (n.startsWith("any-")) {
    const rest = n.slice(4);
    if (hasOwn(PREDEFINED, rest)) return PREDEFINED[rest];
  }
  return null;
}

function swapId(name: string): string | null {
  const slash = name.indexOf("/");
  const base = slash >= 0 ? name.slice(0, slash) : name;
  const variant = slash >= 0 ? name.slice(slash + 1) : null;
  const parts = base.split("-");
  if (parts.length !== 2) return null;
  let swapped = `${parts[1]}-${parts[0]}`;
  if (variant !== null) swapped += `/${variant}`;
  return swapped;
}

function compiledFor(
  id: string,
  direction: string,
  stack: [string, string][] = [],
): Compiled {
  if (stack.some(([sid, sdir]) => sid === id && sdir === direction)) {
    throw new UnsupportedTransformError(`circular transform chain through ${id}`);
  }
  const entry = memo<Compiled | Unsupported>(`compiled:${direction}:${id}`, () =>
    compileUncached(id, direction, [...stack, [id, direction]]),
  );
  if (entry instanceof Unsupported) throw new UnsupportedTransformError(entry.reason);
  return entry;
}

function compileUncached(
  id: string,
  direction: string,
  stack: [string, string][],
): Compiled | Unsupported {
  try {
    const rec = recordIndex()[id];
    if (!rec) throw new UnsupportedTransformError(`no transform ${JSON.stringify(id)}`);
    const compiler = new RuleCompiler(artifact(), unicodeProperties(), direction, stack);
    compiler.compile(rec.rule);
    return new Compiled(id, direction, compiler.filter, compiler.steps);
  } catch (e) {
    if (e instanceof UnsupportedTransformError) return new Unsupported(e.message);
    throw e;
  }
}

function supported(id: string, direction: string): boolean {
  try {
    compiledFor(id, direction);
    return true;
  } catch (e) {
    if (e instanceof UnsupportedTransformError) return false;
    throw e;
  }
}

function stepFor(
  name: string,
  filter: SetExpr | null,
  opts: { inverse: boolean; stack: [string, string][] },
): InvokeStep {
  if (opts.inverse) {
    const op = predefOp(name);
    if (op !== null) {
      const inv = SPECIAL_INVERSE[op];
      if (inv === undefined) {
        throw new UnsupportedTransformError(`no inverse for ${PREDEF_NAMES[op]}`);
      }
      return new InvokeStep(null, inv, filter);
    }
    const swapped = swapId(name);
    if (swapped === null) throw new UnsupportedTransformError(`no inverse for ${name}`);
    const entry = aliasLookup(swapped);
    if (entry === null) {
      throw new UnsupportedTransformError(
        `the inverse of ${name} (${swapped}) is not in the package`,
      );
    }
    return validatedStep(entry, filter, opts.stack);
  }
  const op = predefOp(name);
  if (op !== null) return new InvokeStep(null, op, filter);
  const entry = aliasLookup(name);
  if (entry === null) {
    throw new UnsupportedTransformError(`references ${name}, which is not in the package`);
  }
  return validatedStep(entry, filter, opts.stack);
}

function validatedStep(
  entry: AliasEntry,
  filter: SetExpr | null,
  stack: [string, string][],
): InvokeStep {
  // force compilation now so an unsupported dependency marks this
  // transform unsupported too
  compiledFor(entry.transform, entry.direction, stack);
  return new InvokeStep([entry.transform, entry.direction], null, filter);
}

function applyFunction(name: string, cps: number[]): number[] {
  const op = predefOp(name);
  if (op !== null) {
    const out = [...cps];
    applyPredef(op, out, 0, out.length);
    return out;
  }
  const entry = aliasLookup(name);
  if (entry === null) {
    throw new UnsupportedTransformError(
      `function transform ${JSON.stringify(name)} is not in the package`,
    );
  }
  const compiled = compiledFor(entry.transform, entry.direction);
  const out = [...cps];
  compiled.apply(out);
  return out;
}

// ---- the predefined operations ---------------------------------------------

/** NFC/NFD/NFKC/NFKD over the baked UCD 18.0.0 tables (never
 * String.prototype.normalize — the engine's Unicode version): the
 * canonical decompositions and combining classes from the generated
 * table, the compatibility decompositions and composition exclusions
 * from the sealed normalization.json artifact. */
function normalizeCps(op: "nfc" | "nfd" | "nfkc" | "nfkd", slice: number[]): number[] {
  return normalizeCodePoints(op, slice);
}

/** The kana + voiced mark compositions (ｶﾞ → ガ) from the Unicode
 * canonical decomposition (the reference's NFD table). */
function kanaComposeMap(): Map<string, number> {
  return memo("kana_compose", () => {
    const m = new Map<string, number>();
    for (const [cp, d] of canonicalDecompositions()) {
      if (d.length === 2 && (d[1] === 0x3099 || d[1] === 0x309a)) {
        m.set(`${d[0]}:${d[1]}`, cp);
      }
    }
    return m;
  });
}

/** Halfwidth-Fullwidth with the kana voiced/semi-voiced composition:
 * a mapped combining dakuten (U+3099 / U+309A) composes with the
 * preceding kana (ｶﾞ → ガ) the way ICU's transform does. */
function halfwidthToFullwidth(slice: number[]): number[] {
  const out: number[] = [];
  const compose = kanaComposeMap();
  for (const cp of slice) {
    const mapped = HALFWIDTH_TO_FULLWIDTH.get(cp) ?? [cp];
    for (const m of mapped) {
      if ((m === 0x3099 || m === 0x309a) && out.length > 0) {
        const comp = compose.get(`${out[out.length - 1]}:${m}`);
        if (comp !== undefined) {
          out[out.length - 1] = comp;
          continue;
        }
      }
      out.push(m);
    }
  }
  return out;
}

function fullwidthToHalfwidth(slice: number[]): number[] {
  const out: number[] = [];
  for (const cp of slice) {
    const r = FULLWIDTH_TO_HALFWIDTH.get(cp);
    if (r !== undefined) {
      out.push(r);
    } else if (cp >= 0x30a1 && cp <= 0x30fa) {
      const d = canonicalDecompositions().get(cp);
      if (d !== undefined && d.length > 1 && d.every((x) => FULLWIDTH_TO_HALFWIDTH.has(x))) {
        for (const x of d) out.push(FULLWIDTH_TO_HALFWIDTH.get(x) as number);
      } else {
        out.push(cp);
      }
    } else {
      out.push(cp);
    }
  }
  return out;
}

// ---- Any-Title (ICU's TitlecaseTransliterator) -----------------------------

// Ruby's String#capitalize uses the Unicode simple titlecase mapping
// (UnicodeData field 14), which differs from JavaScript's full
// toUpperCase for 181 code points: ß → Ss, the titlecase digraphs
// (ǆ → ǅ), the Georgian Mtavruli capitals (→ Mkhedruli), the Greek
// ypogegrammeni forms and the ligatures. The runs/literals below are
// those code points, derived from the Ruby reference's capitalize over
// U+0000..U+10FFFF (where it differs from String.fromCodePoint(cp)
// .toUpperCase()).
const TITLE_RUNS: ReadonlyArray<readonly [number, number, number]> = [
  [0x10d0, 0x10fa, 0],
  [0x10fd, 0x10ff, 0],
  [0x1c90, 0x1cba, -3008],
  [0x1cbd, 0x1cbf, -3008],
  [0x1f80, 0x1f87, 8],
  [0x1f88, 0x1f8f, 0],
  [0x1f90, 0x1f97, 8],
  [0x1f98, 0x1f9f, 0],
  [0x1fa0, 0x1fa7, 8],
  [0x1fa8, 0x1faf, 0],
];
const TITLE_ONE: ReadonlyArray<readonly [number, ReadonlyArray<number>]> = [
  [0xdf, [0x53, 0x73]],
  [0x1c4, [0x1c5]],
  [0x1c5, [0x1c5]],
  [0x1c6, [0x1c5]],
  [0x1c7, [0x1c8]],
  [0x1c8, [0x1c8]],
  [0x1c9, [0x1c8]],
  [0x1ca, [0x1cb]],
  [0x1cb, [0x1cb]],
  [0x1cc, [0x1cb]],
  [0x1f1, [0x1f2]],
  [0x1f2, [0x1f2]],
  [0x1f3, [0x1f2]],
  [0x587, [0x535, 0x582]],
  [0x1fb2, [0x1fba, 0x345]],
  [0x1fb3, [0x1fbc]],
  [0x1fb4, [0x386, 0x345]],
  [0x1fb7, [0x391, 0x342, 0x345]],
  [0x1fbc, [0x1fbc]],
  [0x1fc2, [0x1fca, 0x345]],
  [0x1fc3, [0x1fcc]],
  [0x1fc4, [0x389, 0x345]],
  [0x1fc7, [0x397, 0x342, 0x345]],
  [0x1fcc, [0x1fcc]],
  [0x1ff2, [0x1ffa, 0x345]],
  [0x1ff3, [0x1ffc]],
  [0x1ff4, [0x38f, 0x345]],
  [0x1ff7, [0x3a9, 0x342, 0x345]],
  [0x1ffc, [0x1ffc]],
  [0xfb00, [0x46, 0x66]],
  [0xfb01, [0x46, 0x69]],
  [0xfb02, [0x46, 0x6c]],
  [0xfb03, [0x46, 0x66, 0x69]],
  [0xfb04, [0x46, 0x66, 0x6c]],
  [0xfb05, [0x53, 0x74]],
  [0xfb06, [0x53, 0x74]],
  [0xfb13, [0x544, 0x576]],
  [0xfb14, [0x544, 0x565]],
  [0xfb15, [0x544, 0x56b]],
  [0xfb16, [0x54e, 0x576]],
  [0xfb17, [0x544, 0x56d]],
];

let titleExceptionMap: Map<number, number[]> | null = null;

/** One code point's full case mapping (titlecase through the simple
 * titlecase mapping, lowercase through toLowerCase — the Ruby
 * reference's String#capitalize / String#downcase of the single
 * character). */
function caseMapOne(cp: number, mode: "title" | "lower"): number[] {
  const ch = String.fromCodePoint(cp);
  if (mode === "lower") return codePoints(ch.toLowerCase());
  if (titleExceptionMap === null) {
    titleExceptionMap = new Map();
    for (const [lo, hi, delta] of TITLE_RUNS) {
      for (let c = lo; c <= hi; c += 1) titleExceptionMap.set(c, [c + delta]);
    }
    for (const [c, out] of TITLE_ONE) titleExceptionMap.set(c, [...out]);
  }
  const ex = titleExceptionMap.get(cp);
  if (ex !== undefined) return [...ex];
  return codePoints(ch.toUpperCase());
}

/** Any-Title: the first cased character of each word is titlecased and
 * the rest of the word lowercased; a word starts at the start of the
 * run or after an uncased, non-case-ignorable character (case-ignorable
 * characters are copied unchanged and keep the mode); the preceding
 * context of the run decides the starting mode (`cased case-ignorable*`
 * → lowercase mode). */
function titlecaseCps(cps: number[], start: number, limit: number): number[] {
  const props = unicodeProperties();
  const cased = props.property("Cased", false);
  const ignorable = props.property("Case_Ignorable", false);

  let doTitle = true;
  let i = start - 1;
  while (i >= 0) {
    const cp = cps[i];
    if (cased.member(cp)) {
      doTitle = false;
      break;
    } else if (!ignorable.member(cp)) {
      break;
    }
    i -= 1;
  }

  const out: number[] = [];
  let k = start;
  while (k < limit) {
    const cp = cps[k];
    k += 1;
    const isCased = cased.member(cp);
    if (!isCased && ignorable.member(cp)) {
      out.push(cp);
      continue;
    }
    out.push(...caseMapOne(cp, doTitle ? "title" : "lower"));
    doTitle = !isCased;
  }
  return out;
}

function applyPredef(op: PredefOp, cps: number[], start: number, limit: number): number {
  if (op === "title") {
    const out = titlecaseCps(cps, start, limit);
    cps.splice(start, limit - start, ...out);
    return start + out.length;
  }
  const slice = cps.slice(start, limit);
  let out: number[];
  if (op === "null") return start + slice.length;
  if (op === "remove") {
    out = [];
  } else if (op === "fullwidth_halfwidth") {
    out = fullwidthToHalfwidth(slice);
  } else if (op === "halfwidth_fullwidth") {
    out = halfwidthToFullwidth(slice);
  } else if (op === "nfc" || op === "nfd" || op === "nfkc" || op === "nfkd") {
    out = normalizeCps(op, slice);
  } else {
    const str = fromCodePoints(slice);
    let norm: string;
    if (op === "lower") norm = str.toLowerCase();
    else if (op === "upper") norm = str.toUpperCase();
    else throw new UnsupportedTransformError(`unknown predefined transform ${JSON.stringify(op)}`);
    out = codePoints(norm);
  }
  cps.splice(start, limit - start, ...out);
  return start + out.length;
}

// ---- public surfaces -------------------------------------------------------

/** The transform catalogue: one record per baked CLDR transform (380),
 * sorted by id, each carrying its metadata and the `supported` flag
 * (its rules compile and every transform it invokes is supported). */
export function transforms(): TransformInfo[] {
  const list = artifact().transforms.map((rec) => {
    const id = rec.id;
    const ok =
      supported(id, "forward") && (rec.direction === "both" ? supported(id, "backward") : true);
    return {
      id,
      aliases: rec.aliases ?? [],
      backward_aliases: rec.backward_aliases ?? [],
      source: rec.source ?? null,
      target: rec.target ?? null,
      direction: rec.direction ?? null,
      visibility: rec.visibility ?? null,
      variant: rec.variant ?? null,
      draft: rec.draft ?? null,
      supported: ok,
    };
  });
  return list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Resolve a transform id through the baked alias index (CLDR ids, the
 * BCP 47-style aliases, the backward aliases, the predefined operations
 * and the CLDR script-name aliases like Hira-Latin):
 * { transform, direction, supported }, or null for an unknown id. */
export function transformLookup(id: string): TransformLookupResult | null {
  const key = String(id).trim();
  if (key === "") return null;
  const op = predefOp(key);
  if (op !== null) {
    return { transform: PREDEF_NAMES[op], direction: "forward", supported: true };
  }
  const entry = aliasLookup(key);
  if (entry === null) return null;
  return {
    transform: entry.transform,
    direction: entry.direction,
    supported: supported(entry.transform, entry.direction),
  };
}

/** Apply a transform (or a predefined operation) to text. Throws
 * UnknownTransformError for an id no alias names and
 * UnsupportedTransformError for a known transform whose rules are
 * outside the engine's scope. */
export function transliterate(text: string, id: string): string {
  const key = String(id).trim();
  const op = predefOp(key);
  if (op !== null) {
    const cps = codePoints(String(text));
    applyPredef(op, cps, 0, cps.length);
    return fromCodePoints(cps);
  }
  const entry = aliasLookup(key);
  if (entry === null) throw new UnknownTransformError(`unknown transform ${JSON.stringify(id)}`);
  const compiled = compiledFor(entry.transform, entry.direction);
  return compiled.applyText(String(text));
}
