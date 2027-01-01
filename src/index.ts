/**
 * rhoella: minimal Fluent (FTL) engine for Metanorma (TypeScript
 * port; wasm-ready — no platform APIs in the engine core).
 *
 * Conformance contract: testsuite/ in the repository root — the Ruby
 * reference (reference/ruby/rhoella.rb) generated the expected
 * resolutions and the upstream classification manifest.
 *
 * Supported syntax (the Fluent subset Metanorma needs): messages
 * `id = pattern` (terms with a leading `-`), message attributes
 * `.attr = pattern` on indented lines, multiline blocks with
 * blank-line lookahead and unbalanced-brace continuation, placeables
 * `{ $var }` / `{ id }` / `{ id.attr }` / `{ -term }` /
 * `{ -term(key: $v) }` / `{ -term.attr }` / `{ FN($v) }`, string
 * literals `{"text"}` with \uXXXX and \UXXXXXX escapes, number
 * literals `{1.5}`, and selectors with exact matching and a mandatory
 * default arm; placeable interiors skip newlines, so a placeable may
 * span lines. Text has NO escape sequences (backslash is a literal
 * character), matching the Fluent grammar.
 *
 * Parser v3 semantics (spec-shaped line machine with junk recovery):
 * line terminators are CR, LF and CRLF. A message block ends at a
 * comment or an id line; an unindented, brace-balanced line ends the
 * block and is junk outside any message; junk is consumed silently
 * and parsing continues; entries whose joined pattern fails to parse
 * are dropped. String literals decode as UTF-16 code units — a
 * surrogate pair may straddle two adjacent string literals, and lone
 * surrogates decode to U+FFFD.
 *
 * Fluent semantics preserved (per the upstream resolution fixtures):
 * a missing variable renders as {$name}; a reference to an unknown
 * message or attribute renders as its own literal {id} / {id.attr};
 * unknown functions render as {FN()}; term parameters bind WITHOUT
 * the outer variables (only call arguments are visible inside a
 * term); cyclic references fall back to their source form and
 * resolution continues; attributes-only messages have no value (an
 * upstream NoValue): formatting one raises, referencing one renders
 * {id}; the number of placeable resolutions per format is bounded.
 * Formats a raw pattern string directly: parses it as a Fluent
 * pattern and resolves it against the variable bag. The entry point
 * for hosts whose catalogs live outside FTL resources (e.g. label
 * vocabularies carrying message values).
 *
 * Public introspection: references() (also on every Message) lists
 * the message and term ids a pattern references — the static analysis
 * strict hosts walk against their catalog; parseWithJunk() returns
 * the messages alongside the junk entries the line machine dropped.
 */

export {
  FluentError,
  ParseError,
  ResolutionError,
  FunctionError,
} from "./errors.js";
import { FluentError, FunctionError, ParseError, ResolutionError } from "./errors.js";
import { fluentDatetime, fluentNumber } from "./fluent_functions.js";
import {
  Cldr,
  CldrError,
  useCldrData,
  clearCldrData,
  cldrDataAvailable,
  LIST_TYPES,
} from "./cldr.js";
import type { CldrReader } from "./cldr.js";
import { punctuationProfile } from "./punctuation.js";
import {
  UnsupportedRuleError,
  Rule,
  RuleSet,
  Group,
  tokenize,
  stripName,
} from "./rbnf.js";
import type { RbnfNode } from "./rbnf.js";
import { PluralRules } from "./plural-rules.js";

export type Element =
  | { tag: "text"; value: string; spans?: Array<[number, number, boolean]> }
  | { tag: "var"; value: string }
  | { tag: "message-ref"; id: string }
  | { tag: "message-attr"; id: string; attr: string }
  | { tag: "term-ref"; id: string; args: CallArguments | null }
  | { tag: "term-attr"; id: string; attr: string; args: CallArguments | null }
  | { tag: "func-ref"; name: string; args: CallArguments }
  | { tag: "select"; selector: RawElement; variants: [string, Element[]][]; fallback: Element[] };

export interface CallArguments {
  named: Record<string, RawElement>;
  positional: RawElement[];
}

/** A registered function callable (the reference:
 * `callable.call(*positional, **named)` — rendered positional arguments
 * and named options as strings in, rendered string out). Argument
 * errors raise FunctionError (rendered as the `FN()` fallback); the
 * registry is per-bundle. */
export type RhoellaFunction =
  (positional: string[], named: Record<string, string>) => string;

// ---------------------------------------------------------------------------
// The default function registry a Bundle starts with: the ISO-style set
// the fleet needs first (the reference's Rhoella::Functions). Registration
// is explicit — a Bundle's registry is the ONLY source of function
// behavior (the resolver has no hard-coded builtins), and an unregistered
// name keeps the `{FN()}` fallback.
// ---------------------------------------------------------------------------

function isNumberString(value: unknown): boolean {
  return /^-?\d+(\.\d+)?$/.test(String(value).trim());
}

function integerOf(value: unknown): number {
  const text = String(value).trim();
  if (!/^-?\d+$/.test(text)) {
    throw new FunctionError(`expects an integer, got ${JSON.stringify(String(value))}`);
  }
  return parseInt(text, 10);
}

/** NUMBER: the Fluent NUMBER builtin (rhoella/rhoella#441) — exact
 * decimal-string math with the Intl.NumberFormat option subset Fluent
 * carries: locale, minimumIntegerDigits, minimumFractionDigits,
 * maximumFractionDigits, useGrouping (auto / always / min2 / never,
 * plus the legacy "true"/"false"), signDisplay, notation (standard /
 * scientific / engineering / compact), compactDisplay, style (decimal /
 * percent / currency / unit) + currency / currencyDisplay / unit /
 * unitDisplay, minimumSignificantDigits / maximumSignificantDigits and
 * numberingSystem. Unknown option names are ignored; a bad value for a
 * known option raises FunctionError (the NUMBER() fallback). An
 * unknown locale raises CldrError; a currency or unit the package does
 * not carry is a loud CldrError. The engine is fluentNumber in
 * fluent_functions.ts (number_format.ts). */
export const NUMBER: RhoellaFunction = (positional, named) => fluentNumber(String(positional), named);

/** SPELLOUT: RBNF-backed number spelling over the sealed CLDR
 * package — `SPELLOUT($n, locale: "ja", ruleset: "spellout-cardinal")`.
 * The ruleset defaults to the locale's citation cardinal (the
 * artifact's role: spellout-cardinal, or the CLDR-marked citation
 * form — masculine/sinokorean where the locale genders them); any
 * other baked ruleset name is addressable. Invalid number arguments
 * raise FunctionError (the `SPELLOUT()` fallback, like NUMBER); a
 * locale or ruleset the package lacks, or rule syntax the evaluator
 * does not implement, raises CldrError — loud, never silently wrong. */
export const SPELLOUT: RhoellaFunction = (value, named) => {
  if (!isNumberString(value)) {
    throw new FunctionError(`SPELLOUT expects a number, got ${JSON.stringify(String(value))}`);
  }
  return Cldr.spellout(integerOf(value), {
    locale: named["locale"] ?? "en-US",
    ruleset: named["ruleset"] ?? "spellout-cardinal",
  });
};

/** ORDINAL: the spellout-ordinal surface ("1st"→"first", ja "第…"),
 * defaulting to the locale's citation ordinal role; per-label key
 * overrides flow from catalogs as term attributes. */
export const ORDINAL: RhoellaFunction = (value, named) => {
  if (!isNumberString(value)) {
    throw new FunctionError(`ORDINAL expects a number, got ${JSON.stringify(String(value))}`);
  }
  return Cldr.ordinal(integerOf(value), {
    locale: named["locale"] ?? "en-US",
    ruleset: named["ruleset"] ?? "spellout-ordinal",
  });
};

/** LIST: fluent's list-conjunction builtin over the baked CLDR
 * listPatterns — `LIST($items, conj: "and"/"or"/"unit")` joins
 * already-localized items with the locale's start/middle/end/"2"
 * pairs (the host localizes; rhoella only joins). Items arrive as a
 * Fluent list variable (rendered ", "-joined — see the formatter) or
 * a literal string of the same shape; locales the package lacks fall
 * back to the bare ", " join (the plurals fallback law). */
export const LIST: RhoellaFunction = (value, named) => {
  const items = String(value).split(", ");
  return Cldr.list(items, {
    locale: named["locale"] ?? "en-US",
    conj: named["conj"] ?? "and",
    style: named["style"] ?? "standard",
  });
};

/** DATETIME: the Fluent DATETIME builtin (rhoella/rhoella#441) over
 * the sealed CLDR date patterns/skeletons and calendar symbols —
 * `DATETIME("2026-12-30", dateStyle: "medium")` / `DATETIME($ts,
 * year: "numeric", month: "long", day: "numeric")` /
 * `DATETIME($ts, timeStyle: "short", timeZone: "UTC")`. ISO-8601 date
 * or date-time input (an offset converts the instant to UTC);
 * unsupported shapes raise FunctionError (the DATETIME() fallback); an
 * unknown locale raises CldrError. The engine is fluentDatetime in
 * fluent_functions.ts (date_format.ts). */
export const DATETIME: RhoellaFunction = (positional, named) => fluentDatetime(String(positional), named);

/** The default registry hash a Bundle starts with. */
export const DEFAULT_FUNCTIONS: Record<string, RhoellaFunction> = {
  NUMBER,
  DATETIME,
  SPELLOUT,
  ORDINAL,
  LIST,
};

/** Internal: a string literal keeps its UTF-16 code units until
 * adjacent-text merge, so a surrogate pair may straddle two adjacent
 * literals. Never present in a stored pattern. */
export interface UnitsElement {
  tag: "units";
  units: number[];
}

export type RawElement = Element | UnitsElement;

export interface Message {
  id: string;
  pattern: Element[] | null;
  attributes: Record<string, Element[]>;
  /** Static analysis: the message and term ids the value pattern
   * references (attributes excluded) — see references(). */
  references(): string[];
}

/** Static analysis: the message and term ids this pattern references
 * (message ids bare, term ids with their leading dash, member
 * attributes stripped), including selectors. Strict hosts walk this
 * against their catalog to fail loudly on unknown references — the
 * engine itself renders unknown references softly, per the upstream
 * fallback fixtures. Variables and function names are not references;
 * duplicates collapse, first appearance wins. */
export function references(pattern: Element[] | null): string[] {
  const refs: string[] = [];
  const walk = (elements: readonly RawElement[]): void => {
    for (const element of elements) {
      switch (element.tag) {
        case "message-ref":
        case "message-attr":
        case "term-ref":
        case "term-attr":
          if (!refs.includes(element.id)) refs.push(element.id);
          break;
        case "select":
          walk([element.selector]);
          for (const [, arm] of element.variants) walk(arm);
          walk(element.fallback);
          break;
      }
    }
  };
  walk(pattern ?? []);
  return refs;
}

/** A block closes into a Message with its static-analysis accessors
 * attached (the reference's Message struct plus Parser#references). */
function message(
  id: string,
  pattern: Element[] | null,
  attributes: Record<string, Element[]>,
): Message {
  return { id, pattern, attributes, references: () => references(pattern) };
}

const ID_LINE = /^(-?[A-Za-z][A-Za-z0-9_-]*)[ \t]*=[ \t]?(.*)$/;
const ATTR_LINE = /^\.([A-Za-z][A-Za-z0-9_-]*)[ \t]*=[ \t]?(.*)$/;
const COMMENT = /^#(##)?/;
const UPPERCASE = /^[A-Z][A-Z0-9_-]*$/;
const IDENT = /[A-Za-z-][A-Za-z0-9_-]*/y;
const ARG_NUMBER = /-?[0-9]+(?:\.[0-9]+)?/y;
const NAMED_ARG = /([A-Za-z][A-Za-z0-9_-]*)[ \t]*:[ \t]*/y;
const REF_NAME = /[A-Za-z-][A-Za-z0-9_-]*/y;
const HEX4 = /^[0-9A-Fa-f]{4}$/;
const HEX6 = /^[0-9A-Fa-f]{6}$/;
// Ruby String#strip's whitespace set: NUL, tab, LF, VT, FF, CR, space.
const RUBY_STRIP = /^[\t\n\v\f\r \x00]+|[\t\n\v\f\r \x00]+$/g;
const SURROGATE = /[\uD800-\uDFFF]/;

function rubyStrip(line: string): string {
  return line.replace(RUBY_STRIP, "");
}

/** Ruby-strip blankness without allocating a stripped string: the
 * whitespace set matches RUBY_STRIP (NUL, tab, LF, VT, FF, CR, space). */
function isBlank(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code !== 0x09 && code !== 0x0a && code !== 0x0b && code !== 0x0c &&
        code !== 0x0d && code !== 0x20 && code !== 0x00) return false;
  }
  return true;
}

/** Line split on CR, LF and CRLF without the regex engine: one pass of
 * charCodeAt, slicing each run between terminators. A CRLF pair is
 * consumed as one terminator (the LF is skipped, not revisited). A
 * trailing terminator yields the same final "" entry as String#split,
 * which parse() then drops. */
function splitLines(source: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i);
    if (code === 0x0d) {
      lines.push(source.slice(start, i));
      if (source.charCodeAt(i + 1) === 0x0a) i += 1;
      start = i + 1;
    } else if (code === 0x0a) {
      lines.push(source.slice(start, i));
      start = i + 1;
    }
  }
  lines.push(source.slice(start));
  return lines;
}

interface Cursor {
  raw: string;
  pos: number;
}

function context(c: Cursor): string {
  // The reference's window: `@raw[[pos - 10, 0].max, 20]` — ten
  // CHARACTERS back from the position, twenty forward. The cursor's
  // position is a UTF-16 index; the window counts code points so an
  // astral character is one, exactly as the reference counts it.
  const before = c.pos < c.raw.length ? c.raw.slice(0, c.pos) : c.raw;
  const point = Array.from(before).length;
  const points = Array.from(c.raw);
  const start = Math.max(point - 10, 0);
  return JSON.stringify(points.slice(start, start + 20).join(""));
}

/** Junk probe: while a message block is probed for junk
 * classification (build), every parse failure throws the shared JUNK
 * signal instead of a fresh ParseError. The thrown object is never
 * inspected on that path — build() only tests FluentError-ness before
 * dropping the entry — so per-entry Error construction, message
 * interpolation and stack capture stay off the hot parse path of a
 * junk-heavy resource. Synchronous with no user code inside a probe,
 * so the flag cannot leak across parses.
 * (Engine flag — not Data, not Context: a transient in-call parser flag,
 * reset before the next parse.) */
let probing = false;
const JUNK = new ParseError("junk entry");

function fail(message: string): never {
  throw probing ? JUNK : new ParseError(message);
}

function failAt(c: Cursor, message: string): never {
  throw probing ? JUNK : new ParseError(`${message} at ${context(c)}`);
}

function skipPlaceableSpaces(c: Cursor): void {
  while (c.pos < c.raw.length) {
    const code = c.raw.charCodeAt(c.pos);
    if (code !== 0x20 && code !== 0x09 && code !== 0x0a) break;
    c.pos += 1;
  }
}

function ident(c: Cursor): string {
  IDENT.lastIndex = c.pos;
  const m = IDENT.exec(c.raw);
  if (!m) failAt(c, "identifier expected");
  c.pos = IDENT.lastIndex;
  return m[0];
}

function expect(c: Cursor, char: string): void {
  if (c.raw[c.pos] !== char) failAt(c, `expected ${JSON.stringify(char)}`);
  c.pos += 1;
}

/** String literals decode as UTF-16 code units — a surrogate pair may
 * straddle two adjacent literals, so the literal keeps its units and
 * adjacent text merges after. Escapes: \" \\ \uXXXX and \UXXXXXX. */
function parseStringLiteral(c: Cursor, skipClose: boolean): UnitsElement {
  c.pos += 1; // opening quote
  const units: number[] = [];
  for (;;) {
    if (c.pos >= c.raw.length) fail("unterminated string literal");
    const char = c.raw[c.pos];
    if (char === '"') {
      c.pos += 1;
      break;
    }
    if (char === "\\") {
      const esc = c.raw[c.pos + 1];
      if (esc === "u") {
        const hex = c.raw.slice(c.pos + 2, c.pos + 6);
        if (!HEX4.test(hex)) fail("bad unicode escape");
        units.push(parseInt(hex, 16));
        c.pos += 6;
      } else if (esc === "U") {
        const hex = c.raw.slice(c.pos + 2, c.pos + 8);
        if (!HEX6.test(hex)) fail("bad unicode escape");
        units.push(parseInt(hex, 16));
        c.pos += 8;
      } else if (esc !== undefined && "{}\\\"".includes(esc)) {
        units.push(esc.charCodeAt(0));
        c.pos += 2;
      } else {
        fail("bad escape in string literal");
      }
    } else {
      units.push(char.charCodeAt(0));
      c.pos += 1;
    }
  }
  skipPlaceableSpaces(c);
  if (!skipClose) expect(c, "}");
  return { tag: "units", units };
}

function decodeUnitsWithMap(units: number[]): { text: string; map: number[] } {
  let out = "";
  const map: number[] = [];
  let i = 0;
  while (i < units.length) {
    const code = units[i];
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < units.length &&
        units[i + 1] >= 0xdc00 && units[i + 1] <= 0xdfff) {
      out += String.fromCodePoint(0x10000 + ((code - 0xd800) << 10) + (units[i + 1] - 0xdc00));
      map[i] = map[i + 1] = out.length - 1;
      i += 2;
    } else if ((code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff) {
      // Lone surrogates and out-of-range code points decode to
      // U+FFFD (a raw \U escape can exceed the Unicode range).
      out += "\u{FFFD}";
      map[i] = out.length - 1;
      i += 1;
    } else {
      out += String.fromCodePoint(code);
      map[i] = out.length - 1;
      i += 1;
    }
  }
  return { text: out, map };
}

function decodeUnits(units: number[]): string {
  let out = "";
  let i = 0;
  while (i < units.length) {
    const code = units[i];
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < units.length &&
        units[i + 1] >= 0xdc00 && units[i + 1] <= 0xdfff) {
      out += String.fromCodePoint(0x10000 + ((code - 0xd800) << 10) + (units[i + 1] - 0xdc00));
      i += 2;
    } else if ((code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff) {
      // Lone surrogates and out-of-range code points decode to
      // U+FFFD (a raw \U escape can exceed the Unicode range).
      out += "\u{FFFD}";
      i += 1;
    } else {
      out += String.fromCodePoint(code);
      i += 1;
    }
  }
  return out;
}

/** Adjacent literal text — including two adjacent string literals
 * each carrying half of a UTF-16 surrogate pair — concatenates: the
 * run's units accumulate raw and decode once, so {"\uD83D"}{"\uDE02"}
 * is the astral emoji. Sections with no string literal take a string
 * fast path: adjacent text elements merge by concatenation (number
 * placeables yield text elements, so adjacency happens), with no
 * per-character units roundtrip. A text element carrying a lone
 * surrogate must still decode to U+FFFD, so it falls back to the
 * units path. */
function mergeAdjacentText(elements: RawElement[]): Element[] {
  let literal = false;
  let straySurrogate = false;
  for (const element of elements) {
    if (element.tag === "units") { literal = true; break; }
    if (element.tag === "text" && SURROGATE.test(element.value)) straySurrogate = true;
  }
  if (!literal && !straySurrogate) {
    const merged: Element[] = [];
    let text: string | null = null;
    for (const element of elements) {
      if (element.tag === "text") {
        text = text === null ? element.value : text + element.value;
      } else {
        if (text !== null) { merged.push({ tag: "text", value: text }); text = null; }
        // No "units" element reaches this run: the scan above diverts
        // any units-bearing pattern to the decode path, so the element
        // is an Element despite the RawElement parameter type.
        merged.push(element as Element);
      }
    }
    if (text !== null) merged.push({ tag: "text", value: text });
    return merged;
  }
  const merged: Element[] = [];
  let units: number[] | null = null;
  let spans: Array<[number, number, boolean]> | null = null;
  const flush = (): void => {
    if (units) {
      const { text, map } = decodeUnitsWithMap(units);
      if (spans === null || (spans.length === 1 && !spans[0][2])) {
        // Pure text: untagged.
        merged.push({ tag: "text", value: text });
      } else if (spans.length === 1 && spans[0][2]) {
        // Pure literal: one span over the whole run.
        merged.push({ tag: "text", value: text, spans: [[0, text.length, true]] });
      } else {
        // Mixed run: the spans map from unit space into decoded-char
        // space (a surrogate pair straddling a text↔literal boundary
        // belongs to the span it starts in).
        merged.push({
          tag: "text",
          value: text,
          spans: spans.map(([uStart, uLen, literal]) => {
            const dStart = map[uStart];
            const dEnd = map[uStart + uLen - 1] + 1;
            return [dStart, dEnd - dStart, literal];
          }),
        });
      }
      units = null;
      spans = null;
    }
  };
  for (const element of elements) {
    if (element.tag === "text") {
      units ??= [];
      spans ??= [];
      const start = units.length;
      for (const ch of element.value) units.push(ch.codePointAt(0)!);
      spans.push([start, units.length - start, false]);
    } else if (element.tag === "units") {
      units ??= [];
      spans ??= [];
      const start = units.length;
      for (const unit of element.units) units.push(unit);
      spans.push([start, element.units.length, true]);
    } else {
      flush();
      merged.push(element);
    }
  }
  flush();
  return merged;
}

function parseElements(c: Cursor, stop: "arm" | null): Element[] {
  const elements: RawElement[] = [];
  let buffer = "";
  while (c.pos < c.raw.length) {
    if (stop === "arm") {
      let scan = c.pos;
      while (scan < c.raw.length) {
        const code = c.raw.charCodeAt(scan);
        if (code !== 0x20 && code !== 0x09 && code !== 0x0a) break;
        scan += 1;
      }
      const ch = c.raw[scan];
      if (ch === "*" || ch === "[" || ch === "}") {
        c.pos = scan;
        break;
      }
    }
    const char = c.raw[c.pos];
    if (char === "{") {
      if (buffer) { elements.push({ tag: "text", value: buffer }); buffer = ""; }
      c.pos += 1;
      elements.push(parsePlaceable(c, stop));
    } else if (stop === null) {
      // Bulk-consume the literal run up to the next placeable opening:
      // one slice instead of a character-by-character buffer append.
      const brace = c.raw.indexOf("{", c.pos);
      const end = brace < 0 ? c.raw.length : brace;
      buffer += c.raw.slice(c.pos, end);
      c.pos = end;
    } else {
      buffer += char;
      c.pos += 1;
    }
  }
  if (buffer) elements.push({ tag: "text", value: buffer });
  return mergeAdjacentText(elements);
}

/** Placeable := "{" Expression "}" */
function parsePlaceable(c: Cursor, stop: "arm" | null): RawElement {
  skipPlaceableSpaces(c);
  if (c.raw[c.pos] === "{") {
    c.pos += 1;
    const inner = parsePlaceable(c, stop);
    skipPlaceableSpaces(c);
    expect(c, "}");
    return inner;
  }
  if (c.raw[c.pos] === '"') {
    const element = parseStringLiteral(c, true);
    skipPlaceableSpaces(c);
    if (c.raw.slice(c.pos, c.pos + 2) === "->") {
      c.pos += 2;
      return parseSelect(c, element, stop);
    }
    expect(c, "}");
    return element;
  }
  if (c.raw[c.pos] && /[0-9-]/.test(c.raw[c.pos])) {
    ARG_NUMBER.lastIndex = c.pos;
    const m = ARG_NUMBER.exec(c.raw);
    if (m) {
      c.pos = ARG_NUMBER.lastIndex;
      const element: RawElement = { tag: "text", value: m[0] };
      skipPlaceableSpaces(c);
      if (c.raw.slice(c.pos, c.pos + 2) === "->") {
        c.pos += 2;
        return parseSelect(c, element, stop);
      }
      expect(c, "}");
      return element;
    }
  }
  if (c.raw[c.pos] === "$") {
    c.pos += 1;
    const name = ident(c);
    skipPlaceableSpaces(c);
    if (c.raw.slice(c.pos, c.pos + 2) === "->") {
      c.pos += 2;
      return parseSelect(c, { tag: "var", value: name }, stop);
    }
    expect(c, "}");
    return { tag: "var", value: name };
  }
  REF_NAME.lastIndex = c.pos;
  const m = REF_NAME.exec(c.raw);
  if (m) {
    c.pos = REF_NAME.lastIndex;
    return parseReference(c, m[0], stop);
  }
  failAt(c, "unsupported placeable");
}

/** Reference expressions: message `{ id }`, member `{ id.attr }`,
 * term `{ -term }` / `{ -term.attr }` (attributes only as
 * selectors), functions `{ UPPERCASE(...) }` (uppercase callee,
 * parentheses required; a lowercase callee with arguments is Junk
 * per the grammar), with optional call arguments on terms and
 * functions. */
function parseReference(c: Cursor, name: string, stop: "arm" | null): RawElement {
  let attribute: string | null = null;
  if (c.raw[c.pos] === ".") {
    c.pos += 1;
    attribute = ident(c);
  }
  skipPlaceableSpaces(c);
  const hasCall = c.raw[c.pos] === "(";
  if (name.startsWith("-")) {
    // Term attributes may carry call arguments (upstream:
    // {-ship.gender(style: "chicago") -> ...}); term values may not
    // be selectors.
    const args = hasCall ? parseCallArguments(c) : null;
    skipPlaceableSpaces(c);
    if (c.raw.slice(c.pos, c.pos + 2) === "->") {
      if (!attribute) fail("term value may not be a selector");
      c.pos += 2;
      return parseSelect(c, { tag: "term-attr", id: name, attr: attribute, args }, stop);
    }
    expect(c, "}");
    return attribute
      ? { tag: "term-attr", id: name, attr: attribute, args }
      : { tag: "term-ref", id: name, args };
  }
  if (UPPERCASE.test(name)) {
    if (!hasCall) fail("function reference requires call arguments");
    const args = parseCallArguments(c);
    skipPlaceableSpaces(c);
    if (c.raw.slice(c.pos, c.pos + 2) === "->") {
      c.pos += 2;
      return parseSelect(c, { tag: "func-ref", name, args }, stop);
    }
    expect(c, "}");
    return { tag: "func-ref", name, args };
  }
  // Message callees are Junk per the grammar.
  if (hasCall) fail("message is not callable");
  skipPlaceableSpaces(c);
  if (c.raw.slice(c.pos, c.pos + 2) === "->") {
    c.pos += 2;
    return parseSelect(
      c,
      attribute ? { tag: "message-attr", id: name, attr: attribute } : { tag: "message-ref", id: name },
      stop,
    );
  }
  expect(c, "}");
  return attribute ? { tag: "message-attr", id: name, attr: attribute } : { tag: "message-ref", id: name };
}

/** CallArguments := "(" (positional | named)* ")"
 * Returns { named, positional }. */
function parseCallArguments(c: Cursor): CallArguments {
  expect(c, "(");
  const named: Record<string, RawElement> = {};
  const positional: RawElement[] = [];
  for (;;) {
    skipPlaceableSpaces(c);
    if (c.raw[c.pos] === ")") break;
    NAMED_ARG.lastIndex = c.pos;
    const m = NAMED_ARG.exec(c.raw);
    if (m) {
      c.pos = NAMED_ARG.lastIndex;
      named[m[1]] = parseArgExpression(c);
    } else {
      positional.push(parseArgExpression(c));
    }
    skipPlaceableSpaces(c);
    if (c.raw[c.pos] === ",") {
      c.pos += 1;
    } else if (c.raw[c.pos] !== ")") {
      failAt(c, "expected , or ) in call arguments");
    }
  }
  expect(c, ")");
  return { named, positional };
}

/** Argument values: string/number literals, variables and
 * references — parsed to the same element shape as placeables. */
function parseArgExpression(c: Cursor): RawElement {
  skipPlaceableSpaces(c);
  if (c.raw[c.pos] === '"') {
    return parseStringLiteral(c, true);
  }
  if (c.raw[c.pos] && /[0-9-]/.test(c.raw[c.pos])) {
    ARG_NUMBER.lastIndex = c.pos;
    const m = ARG_NUMBER.exec(c.raw);
    if (m) {
      c.pos = ARG_NUMBER.lastIndex;
      return { tag: "text", value: m[0] };
    }
  }
  if (c.raw[c.pos] === "$") {
    c.pos += 1;
    return { tag: "var", value: ident(c) };
  }
  REF_NAME.lastIndex = c.pos;
  const m = REF_NAME.exec(c.raw);
  if (m) {
    c.pos = REF_NAME.lastIndex;
    const name = m[0];
    // Function calls nest in arguments ({ IDENTITY(IDENTITY(1)) });
    // member references resolve ({ IDENTITY(foo.attr) }); a lowercase
    // callee with parentheses stays Junk via the caller.
    if (UPPERCASE.test(name) && c.raw[c.pos] === "(") {
      return { tag: "func-ref", name, args: parseCallArguments(c) };
    }
    if (c.raw[c.pos] === ".") {
      c.pos += 1;
      return { tag: "message-attr", id: name, attr: ident(c) };
    }
    return { tag: "message-ref", id: name };
  }
  failAt(c, "unsupported argument");
}

/** SelectExpression := expression "->" variants; the default arm is
 * mandatory. Variant keys are matched as raw strings. */
function parseSelect(c: Cursor, selector: RawElement, stop: "arm" | null): RawElement {
  const variants: [string, Element[]][] = [];
  let fallback: Element[] | null = null;
  for (;;) {
    skipPlaceableSpaces(c);
    const defaultArm = c.raw[c.pos] === "*";
    if (defaultArm) c.pos += 1;
    if (c.raw[c.pos] !== "[") failAt(c, "selector arm expected");
    c.pos += 1;
    const close = c.raw.indexOf("]", c.pos);
    if (close < 0) fail("unclosed arm key");
    const key = rubyStrip(c.raw.slice(c.pos, close));
    c.pos = close + 1;
    skipPlaceableSpaces(c);
    const elements = parseElements(c, "arm");
    variants.push([key, elements]);
    if (defaultArm) fallback = elements;
    skipPlaceableSpaces(c);
    if (c.raw[c.pos] === "}") { c.pos += 1; break; }
  }
  if (fallback === null) fail("selector without default arm");
  return { tag: "select", selector, variants, fallback };
}

/** Brace balance of the block so far (value + attribute sections),
 * ignoring brace characters inside string literals. Line-wise scan in
 * the joined order — the "\n" separators are state no-ops — without
 * the join's allocation. */
function unbalanced(block: Block): boolean {
  let open = 0;
  let inString = false;
  const scan = (line: string): void => {
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inString) {
        if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === "{") open += 1;
      else if (ch === "}") open -= 1;
    }
  };
  for (const line of block.value) scan(line);
  for (const key of Object.keys(block.attrs)) for (const line of block.attrs[key]) scan(line);
  return open > 0;
}

interface Block {
  id: string;
  line: string;
  value: string[];
  attrs: Record<string, string[]>;
  current: string;
}

function currentSection(block: Block): string[] {
  return block.current === "value" ? block.value : block.attrs[block.current];
}

/** One pattern section: strip the common indent, drop leading blank
 * lines, join with "\n", parse. */
function parseSection(lines: string[]): Element[] {
  let prefix = -1;
  for (const line of lines) {
    if (line === "") continue;
    let n = 0;
    while (n < line.length) {
      const code = line.charCodeAt(n);
      if (code !== 0x20 && code !== 0x09) break;
      n += 1;
    }
    if (prefix < 0 || n < prefix) {
      prefix = n;
      if (prefix === 0) break;
    }
  }
  if (prefix < 0) prefix = 0;
  let start = 0;
  let end = lines.length;
  // Blankness of the prefix-stripped line, without slicing it first.
  const strippedBlank = (line: string): boolean =>
    line.length <= prefix ? true : isBlank(line.slice(prefix));
  while (end - start > 1 && strippedBlank(lines[start])) start += 1;
  const joined: string[] = [];
  for (let i = start; i < end; i++) joined.push(lines[i].slice(prefix));
  return parseElements({ raw: joined.join("\n"), pos: 0 }, null);
}

/** A block closes into a Message when its joined patterns parse; a
 * pattern that fails to parse is Junk — the entry is dropped. An
 * attributes-only message has no value (upstream NoValue). */
function build(block: Block, errors: BundleError[]): Message | null {
  probing = true;
  try {
    let pattern: Element[] | null;
    try {
      pattern = parseSection(block.value);
    } catch (err) {
      if (err instanceof FluentError) {
        errors.push({ type: "Parser", desc: `broken value on ${block.id}` });
        return null;
      }
      throw err;
    }
    if (block.value.every((l) => isBlank(l))) pattern = null;
    const attributes: Record<string, Element[]> = {};
    for (const key of Object.keys(block.attrs)) {
      try {
        attributes[key] = parseSection(block.attrs[key]);
      } catch (err) {
        if (!(err instanceof FluentError)) throw err;
        // A broken attribute is dropped; the message keeps its
        // recoverable parts (upstream handles partial messages).
        errors.push({ type: "Parser", desc: `broken attribute .${key} on ${block.id}` });
      }
    }
    if (pattern === null && Object.keys(attributes).length === 0) {
      errors.push({ type: "Parser", desc: `no value on ${block.id}` });
    } else if (Object.values(attributes).some((elements) => elements.length === 0)) {
      errors.push({ type: "Parser", desc: `no attribute value on ${block.id}` });
    }
    return message(block.id, pattern, attributes);
  } finally {
    probing = false;
  }
}

/** The block's raw source: the id line, the continuation lines, then
 * the attribute lines — the joined order the parser reads. */
function blockSource(block: Block): string {
  const lines = [block.line, ...block.value.slice(1)];
  for (const key of Object.keys(block.attrs)) lines.push(...block.attrs[key]);
  return lines.join("\n");
}

export interface JunkEntry {
  /** The dropped message block's id, or null for junk consumed
   * outside any message. */
  id: string | null;
  /** The junk entry's raw source lines, newline-joined. */
  source: string;
}

/** A construction-error record (the reference's Bundle::Error):
 * `type` is "Parser" (junk and degenerate entries, recorded as the
 * resource parses) or "Overriding" (a duplicate message or function
 * registration — the first definition wins). */
export interface BundleError {
  type: "Parser" | "Overriding";
  desc: string;
}

export interface ParseResult {
  messages: Message[];
  /** Junk entries in source order: blocks whose joined pattern failed
   * to parse (id and raw source) and junk consumed outside any
   * message (id null). The reference drops junk silently; this is the
   * port-side introspection of that classification. */
  junk: JunkEntry[];
  /** The Parser-class construction-error records (the reference's
   * bundle errors): every junk entry and run, every broken value and
   * broken attribute, and the degenerate no-value shapes. */
  errors: BundleError[];
}

/** Parse with junk-entry metadata: the same messages as parse(), plus
 * every entry the line machine classified as junk and the
 * construction-error records. */
export function parseWithJunk(source: string): ParseResult {
  const lines = splitLines(source);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const messages: Message[] = [];
  const junk: JunkEntry[] = [];
  const errors: BundleError[] = [];
  let block: Block | null = null;
  // Junk runs consumed outside any message: consecutive junk lines
  // form one introspection entry; blank lines and comments end the run.
  // The construction-error list records every junk line separately, as
  // the reference does (rhoella/rhoella#264 — the fuzz corpus pins it).
  let junkRun: string[] | null = null;
  const flushJunk = (): void => {
    if (junkRun) {
      const source = junkRun.join("\n");
      junk.push({ id: null, source });
      for (const line of junkRun) {
        errors.push({ type: "Parser", desc: `junk line ${JSON.stringify(line)}` });
      }
      junkRun = null;
    }
  };
  const close = (): void => {
    if (!block) return;
    const built = build(block, errors);
    if (built) messages.push(built);
    else junk.push({ id: block.id, source: blockSource(block) });
    block = null;
  };
  const indented = (line: string): boolean => {
    const code = line.charCodeAt(0);
    return code === 0x20 || code === 0x09;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = ID_LINE.exec(line);
    const blank = match === null && isBlank(line);
    if (match) {
      flushJunk();
      close();
      block = { id: match[1], line, value: [match[2]], attrs: {}, current: "value" };
    } else if (COMMENT.test(line) || (blank && !block)) {
      flushJunk();
      close();
    } else if (blank) {
      flushJunk();
      if (!block) continue;
      // Lookahead: the blank line is interior to the block when a
      // later line continues it (indented, or the pattern is still
      // unbalanced); otherwise the message ends here.
      let j = i + 1;
      while (j < lines.length && isBlank(lines[j])) j += 1;
      const nxt = j < lines.length ? lines[j] : null;
      if (nxt !== null && (indented(nxt) || unbalanced(block))) {
        currentSection(block).push("");
      } else {
        close();
      }
    } else if (block && indented(line)) {
      const attr = ATTR_LINE.exec(rubyStrip(line));
      if (attr) {
        // An indented `.attr = value` line opens an attribute
        // section of the current message.
        block.attrs[attr[1]] = [attr[2]];
        block.current = attr[1];
      } else {
        // Continuation: indented lines, and — while the pattern has
        // unbalanced braces — unindented lines too.
        currentSection(block).push(line);
      }
    } else if (block && unbalanced(block)) {
      currentSection(block).push(line);
    } else if (block) {
      // An unindented, brace-balanced line ends the block; the line
      // itself is junk outside any message.
      close();
      (junkRun ??= []).push(line);
    } else {
      // Junk outside any message: consumed, parsing continues.
      (junkRun ??= []).push(line);
    }
  }
  close();
  flushJunk();
  return { messages, junk, errors };
}

export function parse(source: string): Message[] {
  return parseWithJunk(source).messages;
}

interface NativeBundleLike {
  addResource(source: string): void;
  format(id: string, varsJson: string | null, attribute: string | null): string | null;
}

function nativeBundle(): NativeBundleLike | null {
  if (!nativeCldrReady) return null;
  try {
    const addon = loadNapiAddon() as Record<string, unknown>;
    const ctor = addon.NativeBundle as (new () => NativeBundleLike) | undefined;
    return ctor ? new ctor() : null;
  } catch {
    return null;
  }
}

function nativeVars(variables: Record<string, unknown>): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(variables ?? {})) {
    if (typeof value === "string") out[key] = value;
    else if (typeof value === "number" || typeof value === "boolean") out[key] = String(value);
    else return null;
  }
  return out;
}

export class Bundle {
  messages = new Map<string, Message>();
  /** The function registry: the ONLY source of function behavior — an
   * unregistered name keeps the `{FN()}` fallback. Starts as a copy of
   * DEFAULT_FUNCTIONS; hosts add their own with register(). */
  readonly functions: Record<string, RhoellaFunction>;
  /** The bundle locale: the CLDR plural category source for the
   * numeric SELECT arm (the reference's `locales.first`). */
  readonly locale: string;
  /** The bundle-level transform (fluent-rs's transform option): a
   * callable applied to the pattern's TEXT elements at format time —
   * never to string literals, number literals, variables, function
   * results or variant keys. */
  readonly transform: ((text: string) => string) | null;
  /** Whether placeables carry the U+2068/U+2069 isolation marks (the
   * reference's `use_isolating`, default FALSE — normative
   * publication, no display marks in the artifact). */
  readonly useIsolating: boolean;
  /** The construction-error list (the reference's `Bundle#errors`):
   * Parser records from the resources, Overriding records from
   * duplicate ids and registrations — the first definition wins. */
  readonly errors: BundleError[] = [];
  private native: NativeBundleLike | null = null;
  private nativeDisabled: boolean;
  private readonly nativeEligible: boolean;

  constructor(options: {
    functions?: Record<string, RhoellaFunction>;
    locale?: string;
    transform?: (text: string) => string;
    useIsolating?: boolean;
  } = {}) {
    this.functions = options.functions ?? { ...DEFAULT_FUNCTIONS };
    this.locale = options.locale ?? "en-US";
    this.transform = options.transform ?? null;
    this.useIsolating = options.useIsolating ?? false;
    // The native lane carries neither host callables nor the transform
    // nor the isolation option: those bundles run the pure engine.
    this.nativeEligible =
      options.functions === undefined && this.locale === "en-US" &&
      !options.transform && !this.useIsolating;
    this.nativeDisabled = !this.nativeEligible;
  }

  /** Register a function callable. Registered functions participate in
   * call expressions `{ FN($x, opt: "v") }`. A duplicate registration
   * records an Overriding error and keeps the first definition
   * (fluent-rs semantics). */
  register(name: string, callable: RhoellaFunction): this {
    if (this.functions[name]) {
      this.errors.push({ type: "Overriding", desc: `function ${name} is already registered` });
    } else {
      this.functions[name] = callable;
    }
    // Host callables cannot cross the FFI boundary: the pure engine runs.
    this.nativeDisabled = true;
    this.native = null;
    return this;
  }

  /** A duplicate message id records an Overriding error and the FIRST
   * definition wins (fluent-rs's allowOverrides=false default); parser
   * junk and degenerate entries record Parser errors. */
  addResource(source: string): this {
    const result = parseWithJunk(source);
    for (const error of result.errors) this.errors.push(error);
    for (const message of result.messages) {
      if (this.messages.has(message.id)) {
        this.errors.push({
          type: "Overriding",
          desc: `message ${message.id} is already defined`,
        });
      } else {
        this.messages.set(message.id, message);
      }
    }
    if (!this.nativeDisabled) {
      this.native ??= nativeBundle();
      this.native?.addResource(source);
    }
    return this;
  }

  /** Whether a PUBLIC message is present (fluent-rs's hasMessage):
   * terms never are, and an entry counts only when it carries a parsed
   * value or at least one attribute with a parsed value — junk and the
   * degenerate no-value shapes are not messages. */
  hasMessage(id: string): boolean {
    if (id.startsWith("-")) return false;
    const message = this.messages.get(id);
    if (!message) return false;
    if (message.pattern && message.pattern.length > 0) return true;
    return Object.values(message.attributes).some((pattern) => pattern.length > 0);
  }

  /** Formats a message. The null value ruling: a direct format of a
   * message with no value (attributes-only, upstream NoValue) returns
   * null — fluent.js and fluent-rs semantics. Unknown messages,
   * unknown attributes and resolution errors still raise. */
  format(id: string, variables: Record<string, unknown> = {}, attribute?: string): string | null {
    if (!this.nativeDisabled && this.native) {
      const vars = nativeVars(variables);
      if (vars !== null) {
        try {
          return this.native.format(id, JSON.stringify(vars), attribute ?? null);
        } catch (error) {
          throw nativeError(error);
        }
      }
    }
    const message = this.messages.get(id);
    if (!message) throw new ResolutionError(`unknown message ${JSON.stringify(id)}`);
    const pattern = attribute
      ? message.attributes[attribute]
      : message.pattern;
    if (attribute && !pattern) {
      throw new ResolutionError(
        `unknown attribute ${JSON.stringify(attribute)} on ${JSON.stringify(id)}`);
    }
    if (pattern === null || pattern === undefined) return null;
    // The cycle stack starts empty for direct attribute formats (the
    // reference: stack = attribute ? [] : [id]): a self-referencing
    // attribute ({qux} inside qux.attr) resolves the message's value
    // fresh, not as a cycle.
    return formatPattern(this.messages, pattern, variables ?? {}, attribute ? [] : [id], new Budget(), this.functions, this.locale, this.transform, this.useIsolating);
  }
}

/** Formats a raw pattern string directly: parses it as a Fluent
 * pattern and resolves it against the variable bag. The entry point
 * for hosts whose catalogs live outside FTL resources (e.g. label
 * vocabularies carrying message values). */
export function format(
  pattern: string,
  variables: Record<string, unknown> = {},
  catalog: Record<string, string> = {},
  options: { useIsolating?: boolean; locale?: string } = {},
): string {
  const messages = new Map<string, Message>();
  for (const [id, value] of Object.entries(catalog)) {
    messages.set(id, message(id, parseElements({ raw: value, pos: 0 }, null), {}));
  }
  return formatPattern(
    messages, parseElements({ raw: pattern, pos: 0 }, null), variables ?? {}, [], new Budget(),
    { ...DEFAULT_FUNCTIONS }, options.locale ?? "en-US", null, options.useIsolating ?? false);
}

/** The bundle transform over one text element: a merged run carrying
 * string-literal segments transforms only its text spans (the spans
 * are decoded-char space; a surrogate pair straddling a text↔literal
 * boundary belongs to the span it starts in). */
function applyTransform(
  element: { value: string; spans?: Array<[number, number, boolean]> },
  transform: ((text: string) => string) | null,
): string {
  if (!transform) return element.value;
  const spans = element.spans;
  if (!spans) return transform(element.value);
  let out = "";
  let pos = 0;
  for (const [start, length, literal] of spans) {
    if (start > pos) out += element.value.slice(pos, start);
    const slice = element.value.slice(start, start + length);
    out += literal ? slice : transform(slice);
    pos = start + length;
  }
  if (pos < element.value.length) out += element.value.slice(pos);
  return out;
}

/** Budget bounds the number of placeable resolutions per top-level
 * format — the fluent-rs TooManyPlaceables defense (bomb.yaml). */
export class Budget {
  static readonly LIMIT = 1000;

  private spent = 0;

  spend(): void {
    this.spent += 1;
    if (this.spent > Budget.LIMIT) throw new ResolutionError("too many placeables");
  }
}

type Functions = Record<string, RhoellaFunction>;

/** fluent.js isolation (upstream isolating.yaml): a placeable is wrapped
 * in U+2068/U+2069 when useIsolating is on and the pattern carries more
 * than one element — message references included (rhoella/rhoella#444) —
 * except bare text, units and term references, which are never isolated. */
const NOT_ISOLATED_TAGS: ReadonlySet<string> = new Set(["text", "units", "term-ref"]);

function formatPattern(
  messages: Map<string, Message>,
  elements: readonly RawElement[],
  variables: Record<string, unknown>,
  stack: string[],
  budget: Budget,
  functions: Functions,
  locale = "en-US",
  transform: ((text: string) => string) | null = null,
  useIsolating = false,
): string {
  const out: string[] = [];
  const isolate = useIsolating && elements.length > 1;
  for (const element of elements) {
    let rendered: string;
    switch (element.tag) {
      case "text":
        rendered = applyTransform(element, transform);
        break;
      case "units": rendered = decodeUnits(element.units); break;
      case "var": rendered = formatVar(variables, element.value, budget); break;
      case "message-ref":
        rendered = formatRef(messages, variables, element.id, stack, budget, functions, locale, transform, useIsolating);
        break;
      case "message-attr":
        rendered = formatAttrRef(messages, variables, element.id, element.attr, stack, budget, functions, locale, transform, useIsolating);
        break;
      case "term-ref":
        rendered = formatTerm(messages, variables, element.id, element.args, stack, budget, functions, locale, transform, useIsolating);
        break;
      case "term-attr":
        rendered = formatTermAttr(messages, variables, element.id, element.attr, element.args, stack, budget, functions, locale, transform, useIsolating);
        break;
      case "func-ref":
        rendered = formatFunction(messages, variables, element.name, element.args, stack, budget, functions, locale, useIsolating);
        break;
      case "select":
        rendered = formatSelect(messages, variables, element, stack, budget, functions, locale, transform, useIsolating);
        break;
    }
    out.push(isolate && !NOT_ISOLATED_TAGS.has(element.tag) ? `⁨${rendered}⁩` : rendered);
  }
  return out.join("");
}

/** The value a variable renders as: missing variables render as their
 * own literal {$name}; a Fluent list variable (an array external
 * argument) renders as its elements joined with ", " (fluent.js
 * semantics) — the join convention the LIST builtin consumes. */
function formatVar(variables: Record<string, unknown>, name: string, budget: Budget): string {
  budget.spend();
  const value = variables[name];
  if (value === undefined || value === null) return `{$${name}}`;
  return Array.isArray(value) ? value.map(String).join(", ") : String(value);
}

function formatRef(
  messages: Map<string, Message>,
  variables: Record<string, unknown>,
  id: string,
  stack: string[],
  budget: Budget,
  functions: Functions,
  locale = "en-US",
  transform: ((text: string) => string) | null = null,
  useIsolating = false,
): string {
  budget.spend();
  const entry = messages.get(id);
  if (!entry) return `{${id}}`;
  if (stack.includes(id)) return `{${id}}`;
  if (entry.pattern === null) return `{${id}}`;
  return formatPattern(messages, entry.pattern, variables, [...stack, id], budget, functions, locale, transform, useIsolating);
}

function formatAttrRef(
  messages: Map<string, Message>,
  variables: Record<string, unknown>,
  id: string,
  attr: string,
  stack: string[],
  budget: Budget,
  functions: Functions,
  locale = "en-US",
  transform: ((text: string) => string) | null = null,
  useIsolating = false,
): string {
  budget.spend();
  const entry = messages.get(id);
  if (!entry) return `{${id}.${attr}}`;

  const cycleKey = `${id}.${attr}`;
  if (stack.includes(cycleKey)) return `{${cycleKey}}`;

  const elements = entry.attributes[attr];
  if (!elements) return `{${cycleKey}}`;

  return formatPattern(messages, elements, variables, [...stack, cycleKey], budget, functions, locale, transform, useIsolating);
}

/** Term parameters bind WITHOUT the outer variables: upstream
 * semantics — externals are not inherited into term resolution, only
 * the call arguments are visible inside. The arguments themselves
 * render in the caller's variable context. */
function formatTerm(
  messages: Map<string, Message>,
  variables: Record<string, unknown>,
  id: string,
  args: CallArguments | null,
  stack: string[],
  budget: Budget,
  functions: Functions,
  locale = "en-US",
  transform: ((text: string) => string) | null = null,
  useIsolating = false,
): string {
  budget.spend();
  const entry = messages.get(id);
  if (!entry) return `{${id}}`;
  if (stack.includes(id)) return `{${id}}`;
  if (entry.pattern === null) return `{${id}}`;
  const named = args ? args.named : {};
  const bound: Record<string, unknown> = {};
  for (const key of Object.keys(named)) {
    bound[key] = renderArg(messages, variables, named[key], stack, budget, functions, locale, transform, useIsolating);
  }
  return formatPattern(messages, entry.pattern, bound, [...stack, id], budget, functions, locale, transform, useIsolating);
}

/** Term-attribute parameters bind without outer variables, like term
 * references (upstream: {-ship.gender(style: "chicago")}). */
function formatTermAttr(
  messages: Map<string, Message>,
  variables: Record<string, unknown>,
  id: string,
  attr: string,
  args: CallArguments | null,
  stack: string[],
  budget: Budget,
  functions: Functions,
  locale = "en-US",
  transform: ((text: string) => string) | null = null,
  useIsolating = false,
): string {
  budget.spend();
  const entry = messages.get(id);
  if (!entry) return `{${id}.${attr}}`;
  const elements = entry.attributes[attr];
  const cycleKey = `${id}.${attr}`;
  if (!elements) return `{${cycleKey}}`;
  if (stack.includes(cycleKey)) return `{${cycleKey}}`;

  const named = args ? args.named : {};
  const bound: Record<string, unknown> = {};
  for (const key of Object.keys(named)) {
    bound[key] = renderArg(messages, variables, named[key], stack, budget, functions, locale, transform, useIsolating);
  }
  return formatPattern(messages, elements, bound, [...stack, cycleKey], budget, functions, locale, transform, useIsolating);
}

/** A function call resolves through the bundle's registry: an
 * unregistered name renders the unknown-function fallback `{FN()}`
 * (name only, per upstream); a registered callable receives the
 * rendered positional arguments and named options, and a
 * FunctionError renders the argument-error fallback `FN()` (no
 * braces, per upstream's arity fixture). */
function formatFunction(
  messages: Map<string, Message>,
  variables: Record<string, unknown>,
  name: string,
  args: CallArguments,
  stack: string[],
  budget: Budget,
  functions: Functions,
  locale = "en-US",
  useIsolating = false,
): string {
  const callable = functions[name];
  if (!callable) return `{${name}()}`;
  const positional = args.positional.map(
    (element) => renderArg(messages, variables, element, stack, budget, functions, locale, null, useIsolating));
  const named: Record<string, string> = {};
  for (const key of Object.keys(args.named)) {
    named[key] = renderArg(messages, variables, args.named[key], stack, budget, functions, locale, null, useIsolating);
  }
  try {
    return callable(positional, named);
  } catch (err) {
    if (err instanceof FunctionError) return `${name}()`;
    throw err;
  }
}

function formatSelect(
  messages: Map<string, Message>,
  variables: Record<string, unknown>,
  element: Extract<Element, { tag: "select" }>,
  stack: string[],
  budget: Budget,
  functions: Functions,
  locale = "en-US",
  transform: ((text: string) => string) | null = null,
  useIsolating = false,
): string {
  const value = renderArg(messages, variables, element.selector, stack, budget, functions, locale, transform, useIsolating);
  // Select matching mirrors the reference: exact string equality first;
  // then a numeric selector value falls back to the CLDR plural
  // category for the bundle locale ([one]/[other]-style keys); the
  // default arm is mandatory and matches last.
  const exact = element.variants.find(([key]) => key === value);
  const category = exact ? null : pluralCategoryFor(value, locale);
  const arm = exact ?? (category !== null
    ? element.variants.find(([key]) => key === category)
    : undefined);
  return formatPattern(messages, arm ? arm[1] : element.fallback, variables, stack, budget, functions, locale, transform, useIsolating);
}

/** The CLDR plural category for a numeric selector value (an integer or
 * decimal string); null for anything else — a non-numeric selector goes
 * straight to the default arm. */
function pluralCategoryFor(value: string, locale: string): string | null {
  return /^-?\d+(?:\.\d+)?$/.test(value) ? PluralRules.category(value, locale) : null;
}

function renderArg(
  messages: Map<string, Message>,
  variables: Record<string, unknown>,
  element: RawElement,
  stack: string[],
  budget: Budget,
  functions: Functions,
  locale = "en-US",
  transform: ((text: string) => string) | null = null,
  useIsolating = false,
): string {
  switch (element.tag) {
    case "var": return formatVar(variables, element.value, budget);
    case "text": return element.value;
    case "message-ref": {
      budget.spend();
      const entry = messages.get(element.id);
      if (!entry || entry.pattern === null) return `{${element.id}}`;
      // A cyclic reference (a message used as a select selector that
      // reaches the message being formatted) falls back to its source
      // form, as formatRef does — never recurses without bound
      // (rhoella-rs#145 fuzz find, 2027-01-01).
      if (stack.includes(element.id)) return `{${element.id}}`;
      return formatPattern(messages, entry.pattern, variables, [...stack, element.id], budget, functions, locale, transform, useIsolating);
    }
    default: return formatPattern(messages, [element], variables, stack, budget, functions, locale, transform, useIsolating);
  }
}

// ---------------------------------------------------------------------------
// The CLDR engine API (Kaleidl-style module functions): the audited
// surface every consumer of the twitter_cldr replacement calls. The
// data lives in the optional rhoella-cldr package (or any directory
// the host supplies); without it these raise CldrError naming the
// install — loud, never silently wrong.
// ---------------------------------------------------------------------------

import { loadNapiAddon } from "./native.js";
import { NATIVE_CLDR_METHODS } from "./native-methods.js";

// Engine flag (not Data, not Context): whether the native CLDR surface
// has been pointed at a sealed package.
let nativeCldrReady = false;

/** Point the Rust core at a sealed package directory and route the CLDR
 * surface through it (the pure readers stay the fallback). */
export function useNativeCldrData(dir: string | null): void {
  if (dir == null) {
    nativeCldrReady = false;
    return;
  }
  const addon = loadNapiAddon() as Record<string, (...args: unknown[]) => unknown>;
  (addon.setCldrDataDir as (path: string) => void)(dir);
  nativeCldrReady = true;
}

// The native core's error text is its Display form, "Kind: message"
// (rhoella-rs#38 wave). Map the kind to the matching class and carry
// the BARE message — the text is contract (rhoella-testsuite v0.1.14
// pins it), byte-identical with the pure path. The doubled prefix the
// napi binding used to build ("Kind: Kind: message") is gone.
function nativeError(error: unknown): FluentError {
  const text = error instanceof Error ? error.message : String(error);
  const sep = text.indexOf(": ");
  if (sep < 0) return new ResolutionError(text);
  const kind = text.slice(0, sep);
  const message = text.slice(sep + 2);
  switch (kind) {
    case "ParseError":
      return new ParseError(message);
    case "ResolutionError":
      return new ResolutionError(message);
    case "FunctionError":
      return new FunctionError(message);
    case "CldrError":
      return new CldrError(message);
    case "UnsupportedRuleError":
      return new UnsupportedRuleError(message);
    default:
      return new FluentError(message);
  }
}

function nativeCldrCall<T>(fn: (...args: unknown[]) => T, ...args: unknown[]): T {
  try {
    return fn(...args);
  } catch (error) {
    throw nativeError(error);
  }
}

function nativeCldr(): Record<string, (...args: unknown[]) => unknown> | null {
  return nativeCldrReady
    ? (loadNapiAddon() as Record<string, (...args: unknown[]) => unknown>)
    : null;
}

function nativeJson(value: string | null | undefined): unknown {
  return value == null ? null : JSON.parse(value);
}

/** RBNF-backed number spelling: spellout(42, { locale: "ja" }) →
 * "四十二". `ruleset` selects a baked ruleset ("spellout-cardinal" is
 * the locale's citation cardinal; "spellout-ordinal" and friends are
 * addressable). Raises CldrError for locales or rulesets the package
 * lacks and for rule syntax beyond the evaluator's documented subset
 * — never silently wrong. */
export function spellout(
  number: number,
  options: { locale?: string; ruleset?: string } = {},
): string {
  const native = nativeCldr();
  if (!Number.isInteger(number)) {
    const bound = (native as Record<string, ((...args: unknown[]) => unknown) | undefined> | null)
      ?.spelloutDecimal;
    if (typeof bound === "function" && Number.isFinite(number)) {
      return nativeCldrCall(
        bound,
        String(number),
        options.locale ?? "en-US",
        options.ruleset ?? "spellout-cardinal",
      ) as string;
    }
  } else if (native) {
    return nativeCldrCall(native.spellout, number, options.locale ?? "en-US", options.ruleset ?? "spellout-cardinal") as string;
  }
  return Cldr.spellout(number, options);
}

/** The ordinal surface: ordinal(1) → "first"; ja/zh ordinate forms
 * come from their baked roles. `ruleset` selects a baked ruleset
 * (default "spellout-ordinal", the citation ordinal). */
export function ordinal(
  number: number,
  options: { locale?: string; ruleset?: string } = {},
): string {
  const native = nativeCldr();
  if (!Number.isInteger(number)) {
    const bound = (native as Record<string, ((...args: unknown[]) => unknown) | undefined> | null)
      ?.ordinalDecimal;
    if (typeof bound === "function" && Number.isFinite(number)) {
      return nativeCldrCall(
        bound,
        String(number),
        options.locale ?? "en-US",
        options.ruleset ?? "spellout-ordinal",
      ) as string;
    }
  } else if (native) {
    return nativeCldrCall(native.ordinal, number, options.locale ?? "en-US", options.ruleset ?? "spellout-ordinal") as string;
  }
  return Cldr.ordinal(number, options);
}

/** The date/time format patterns (cldr-dates-full's gregorian): the
 * twelve standard patterns (date/time/datetime × full/long/medium/
 * short) and the availableFormats skeleton map. Rhoella owns the
 * PATTERNS — a datetime pattern composes date and time through {1}/{0},
 * which stay the host's to fill. null through the subtag ladder for a
 * locale the package lacks; CldrError for an unknown kind or width. */
export function datePattern(
  locale: string,
  kind: "date" | "time" | "datetime" | string = "date",
  format: "full" | "long" | "medium" | "short" | string = "long",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.datePattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, kind, format) as string | null;
  }
  return Cldr.datePattern(locale, kind, format);
}

export function dateSkeleton(locale: string, skeleton: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.dateSkeleton];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, skeleton) as string | null;
  }
  return Cldr.dateSkeleton(locale, skeleton);
}

/** The date interval formats (rhoella/rhoella#166): the skeleton's
 * greatest-difference map ({"d": "MMM d – d, y", …}). null for a
 * locale the package lacks (subtag ladder) or an unknown skeleton (a
 * lookup miss, not an error). The {0}/{1} placeholders stay the
 * host's to fill. */
export function dateIntervalPatterns(
  locale: string,
  skeleton: string,
): Record<string, string> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.dateIntervalPatterns];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale, skeleton) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as Record<string, string>);
  }
  return Cldr.dateIntervalPatterns(locale, skeleton);
}

/** The interval pattern for two datetimes whose greatest difference is
 * greatestDifference ("y"/"M"/"d"/"H"/"m"/"a"/…): the skeleton's
 * pattern for that component, or the locale's intervalFormatFallback
 * when the skeleton lacks the component (ICU's composition law). null
 * for a locale or skeleton the package lacks, and when no fallback is
 * prescribed. */
export function dateIntervalPattern(
  locale: string,
  skeleton: string,
  greatestDifference: string,
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.dateIntervalPattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, skeleton, greatestDifference) as string | null;
  }
  return Cldr.dateIntervalPattern(locale, skeleton, greatestDifference);
}

/** The locale's intervalFormatFallback template ("{0} – {1}"); null
 * for a locale the package lacks. */
export function intervalFormatFallback(locale: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.intervalFormatFallback];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale) as string | null;
  }
  return Cldr.intervalFormatFallback(locale);
}

/** The relative-date vocabulary (cldr-dates-full's fields): field
 * display names, the exact relatives, and the future/past relative-
 * time patterns. Rhoella owns the PATTERNS — a relative-time pattern's
 * {0} stays the host's to fill. null through the subtag ladder for a
 * locale the package lacks; CldrError for an unknown field, category
 * or direction; an offset the locale lacks an exact form for is a
 * lookup miss. */
export function dateFieldName(field: string, locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.dateFieldName];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, field, locale) as string | null;
  }
  return Cldr.dateFieldName(field, locale);
}

export function relativeDate(field: string, offset: number, locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.relativeDate];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, field, offset, locale) as string | null;
  }
  return Cldr.relativeDate(field, offset, locale);
}

export function relativeTimePattern(
  field: string,
  count: string | number,
  locale = "en-US",
  direction: "future" | "past" | string = "future",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.relativeTimePattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, field, String(count), locale, direction) as string | null;
  }
  return Cldr.relativeTimePattern(field, count, locale, direction);
}

/** The currency vocabulary (cldr-numbers-full): the display names, the
 * standard and narrow symbols, and the per-plural-category amount
 * patterns composed as "{0} <name>" — the units family's contract (the
 * {0} stays the host's to fill). null through the subtag ladder for a
 * locale the package lacks; CldrError for an unknown form or category,
 * and a currency the package does not carry. */
export function currencyName(code: string, locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.currencyName];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, code, locale) as string | null;
  }
  return Cldr.currencyName(code, locale);
}

export function currencySymbol(
  code: string,
  locale = "en-US",
  form: "standard" | "narrow" | string = "standard",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.currencySymbol];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, code, locale, form) as string | null;
  }
  return Cldr.currencySymbol(code, locale, form);
}

export function currencyPattern(code: string, count: string | number, locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.currencyPattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, code, String(count), locale) as string | null;
  }
  return Cldr.currencyPattern(code, count, locale);
}

/** The RBNF discovery surface: the public rulesets a locale's baked
 * groups carry (the names spellout/ordinal accept) and the roles map
 * (the citation cardinal/ordinal, null where CLDR has none). Throws
 * CldrError for a locale the package lacks. */
export function rbnfRulesets(locale: string): { roles: Record<string, string | null>; rulesets: string[] } {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.rbnfRulesets];
  if (typeof bound === "function") {
    return nativeJson(nativeCldrCall(bound, locale) as string) as { roles: Record<string, string | null>; rulesets: string[] };
  }
  return Cldr.rbnfRulesets(locale);
}

/** The symbol tables for a calendar in a locale (rhoella/rhoella#169):
 * months, days, dayPeriods, quarters, eras — gregorian by default, plus
 * the sixteen non-gregorian CLDR calendars. Null for a locale the
 * package lacks; an unknown calendar name throws CldrError. */
export function calendarSymbols(
  locale: string,
  calendar = "gregorian",
): Record<string, unknown> | null {
  const native = nativeCldr();
  if (native) {
    return nativeJson(
      nativeCldrCall(native.calendarSymbols, locale, calendar) as string | null,
    ) as Record<string, unknown> | null;
  }
  return Cldr.calendarSymbols(locale, calendar);
}

/** The localized name for a time zone (rhoella/rhoella#184): the zone's
 * own table name when the locale carries one (CLDR 49: Etc/UTC), else
 * the name of the zone's current metazone. Null for a zone or locale
 * the package lacks; an unknown width or kind throws CldrError. */
export function timeZoneName(
  zone: string,
  locale = "en-US",
  width = "long",
  kind = "generic",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.timeZoneName];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, zone, locale, width, kind) as string | null;
  }
  return Cldr.timeZoneName(zone, locale, width, kind);
}

/** The locale's exemplar city for a time zone (rhoella/rhoella#184). */
export function timeZoneExemplarCity(zone: string, locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.timeZoneExemplarCity];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, zone, locale) as string | null;
  }
  return Cldr.timeZoneExemplarCity(zone, locale);
}

/** The localized name of a CLDR metazone (rhoella/rhoella#184). */
export function metazoneName(
  metazone: string,
  locale = "en-US",
  width = "long",
  kind = "generic",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.metazoneName];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, metazone, locale, width, kind) as string | null;
  }
  return Cldr.metazoneName(metazone, locale, width, kind);
}

/** The locale's time zone format templates (rhoella/rhoella#184). */
export function timeZoneFormats(locale = "en-US"): Record<string, string> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.timeZoneFormats];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, string>);
  }
  return Cldr.timeZoneFormats(locale);
}

/** The current metazone of a time zone (rhoella/rhoella#184): the
 * derived zone → metazone map. Null for a zone the package does not
 * map. */
export function timeZoneMetazone(zone: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.timeZoneMetazone];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, zone) as string | null;
  }
  return Cldr.timeZoneMetazone(zone);
}

/** The per-locale CLDR delimiters (rhoella-cldr >= 0.2.7, rhoella#93):
 * quotation_start/end and alternate_quotation_start/end — the
 * punctuation profiles' quotes basis. Null for locales the package
 * lacks — the locale-function fallback law. */
export function delimiters(locale: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.delimiters];
  if (typeof bound === "function") {
    return nativeJson(nativeCldrCall(bound, locale) as string | null) as Record<string, unknown> | null;
  }
  return Cldr.delimiters(locale);
}

/** The display name for a code (language, script or territory) in a
 * locale (rhoella#39): displayName("de", "fr") → "allemand". Null for a
 * code or locale the package lacks — the locale-function fallback law. */
export function displayName(
  code: string,
  locale = "en-US",
  kind: "language" | "script" | "territory" = "language",
): string | null {
  const native = nativeCldr();
  if (native) return nativeCldrCall(native.displayName, code, locale, kind) as string | null;
  return Cldr.displayName(code, locale, kind);
}

/** The code pattern for a display-name kind (rhoella/rhoella#171):
 * "Language: {0}" / "Script: {0}" / "Region: {0}" — the {0} stays the
 * host's to fill. Null for a locale the package lacks; CldrError for
 * an unknown kind. */
export function codePattern(kind: string, locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.codePattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, kind, locale) as string | null;
  }
  return Cldr.codePattern(kind, locale);
}

/** The locale display pattern (rhoella/rhoella#437): the three CLDR
 * patterns a host composes localized display names with —
 * locale_pattern ("{0} ({1})"), locale_separator ("{0}, {1}") and
 * locale_key_type_pattern ("{0}: {1}"). null for a locale the package
 * lacks. */
export function localeDisplayPattern(locale = "en-US"): Record<string, string> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.localeDisplayPattern];
  if (typeof bound === "function") {
    return nativeJson(nativeCldrCall(bound, locale) as string | null) as Record<string, string> | null;
  }
  return Cldr.localeDisplayPattern(locale);
}

/** The subdivision display names (rhoella/rhoella#435): the CLDR
 * cldr-subdivisions-full record through the subtag ladder — names
 * (code → display name), locale and inherited_from. null for a locale
 * the package carries none for. */
export function subdivisionNames(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.subdivisionNames];
  if (typeof bound === "function") {
    return nativeJson(nativeCldrCall(bound, locale) as string | null) as Record<string, unknown> | null;
  }
  return Cldr.subdivisionNames(locale);
}

/** One subdivision display name (rhoella/rhoella#435): null for an
 * unknown code or locale. */
export function subdivisionName(code: string, locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.subdivisionName];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, code, locale) as string | null;
  }
  return Cldr.subdivisionName(code, locale);
}

/** The unit vocabulary (the units-domain model): the localized display
 * names, per-count patterns and compound patterns a renderer needs to
 * localize a measurement — the number itself renders on the host
 * (rhoella#36): a pattern's {0} is the host's to fill. null for a
 * locale the package lacks; CldrError for an unknown form, compound or
 * category, and a unit the package does not carry. */
export function unitName(
  unit: string,
  locale = "en-US",
  form: "long" | "short" | "narrow" = "long",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.unitName];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, unit, locale, form) as string | null;
  }
  return Cldr.unitName(unit, locale, form);
}

export function unitPattern(
  unit: string,
  count: string | number,
  locale = "en-US",
  form: "long" | "short" | "narrow" = "long",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.unitPattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, unit, String(count), locale, form) as string | null;
  }
  return Cldr.unitPattern(unit, count, locale, form);
}

export function unitCompoundPattern(
  compound: string,
  count: string | number | null,
  locale = "en-US",
  form: "long" | "short" | "narrow" = "long",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.unitCompoundPattern];
  if (typeof bound === "function") {
    return nativeCldrCall(
      bound,
      compound,
      count === null ? null : String(count),
      locale,
      form,
    ) as string | null;
  }
  return Cldr.unitCompoundPattern(compound, count, locale, form);
}

/** The mixed-unit composition (rhoella/rhoella#168, TR35 Unit
 * Sequences): join already-localized unit quantities with the locale's
 * unit listPattern at the width the form names (long → unit, short →
 * unit-short, narrow → unit-narrow). The list law's ", " join is the
 * locale-miss fallback. */
export function unitSequence(
  items: unknown[],
  locale = "en-US",
  form: "long" | "short" | "narrow" = "long",
): string {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.unitSequence];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, JSON.stringify(items.map(String)), locale, form) as string;
  }
  return Cldr.unitSequence(items.map(String), locale, form);
}

/** The durationUnit pattern (rhoella#168): "h:mm" / "h:mm:ss" / "m:ss"
 * for the skeleton type; null for a locale the package lacks. */
export function durationPattern(kind: string, locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.durationPattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, kind, locale) as string | null;
  }
  return Cldr.durationPattern(kind, locale);
}

/** The coordinateUnit display name ("cardinal direction" / "direction")
 * per form (rhoella#168); null for a locale the package lacks. */
export function coordinateUnitName(
  locale = "en-US",
  form: "long" | "short" | "narrow" = "long",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.coordinateUnitName];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, form) as string | null;
  }
  return Cldr.coordinateUnitName(locale, form);
}

/** The coordinateUnit direction template ("{0} east") per form
 * (rhoella#168); null for a locale the package lacks. */
export function coordinateUnitPattern(
  direction: string,
  locale = "en-US",
  form: "long" | "short" | "narrow" = "long",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.coordinateUnitPattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, direction, locale, form) as string | null;
  }
  return Cldr.coordinateUnitPattern(direction, locale, form);
}

/** The number-symbol record for a locale (rhoella#25): decimal/group/
 * plus/minus/percent signs, minimumGroupingDigits and the decimal
 * pattern — the per-locale symbol set number formatting needs (the
 * plurimath surface). null for locales the package lacks; CldrError
 * when no package is installed. */
export function numberSymbols(locale: string): Record<string, unknown> | null {
  const native = nativeCldr();
  if (native) return nativeJson(nativeCldrCall(native.numberSymbols, locale) as string | null) as Record<string, unknown> | null;
  return Cldr.numberSymbols(locale);
}

/** The number config for a locale (rhoella#35): the symbol record plus
 * "patterns" (the decimal pattern) and "grouping" (primary / secondary
 * sizes read off it) with minimumGroupingDigits as a number — the l10n
 * config the number renderer (plurimath) consumes. null for locales the
 * package lacks; CldrError when no package is installed. */
export function numberFormat(locale: string): Record<string, unknown> | null {
  const native = nativeCldr();
  if (native) return nativeJson(nativeCldrCall(native.numberFormat, locale) as string | null) as Record<string, unknown> | null;
  return Cldr.numberFormat(locale);
}

/** The remaining number config for a locale (rhoella/rhoella#436): the
 * scientific format pattern, the rational (fraction) patterns and the
 * misc patterns (approximately / atLeast / atMost / range) — beside the
 * decimal/percent/currency patterns of numberFormat. null for locales
 * the package lacks. */
export function numberPatterns(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.numberPatterns];
  if (typeof bound === "function") {
    return nativeJson(nativeCldrCall(bound, locale) as string | null) as Record<string, unknown> | null;
  }
  return Cldr.numberPatterns(locale);
}

/** The CLDR plural category for a number in a locale (delegates to
 * the package-fed evaluator behind the plural selectors). `type`
 * selects the CLDR table: "cardinal" (default) or "ordinal". */
export function pluralCategory(
  number: string | number,
  locale = "en-US",
  type: "cardinal" | "ordinal" = "cardinal",
): string {
  const native = nativeCldr();
  if (native) return nativeCldrCall(native.pluralCategory, String(number), locale, type) as string;
  return PluralRules.category(number, locale, type);
}

/** The CLDR plural category for a range (rhoella/rhoella#187): the
 * TR35 plural-ranges table maps a <start, end> plural-category pair
 * to the category of the range; each of start/end is a number (the
 * category derives through the plural rules) or a category name; a
 * missing pair falls to the TR35 default — the end category. */
export function pluralRange(
  start: string | number,
  end: string | number,
  locale = "en-US",
): string {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.pluralRange];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, String(start), String(end), locale) as string;
  }
  return Cldr.pluralRange(start, end, locale);
}

/** The week vocabulary for a locale (rhoella/rhoella#190): the
 * resolved weekData record — region, first_day, min_days,
 * weekend_start, weekend_end and week_of_preference. Null for a locale
 * the package lacks. */
export function weekData(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.weekData];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.weekData(locale);
}

/** The measurement vocabulary for a locale (rhoella/rhoella#212): the
 * territory-resolved measurementData record — region, measurement_system,
 * temperature_system, paper_size. Null for a locale the package lacks. */
export function measurementData(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.measurementData];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.measurementData(locale);
}

/** The locale layout facts (rhoella/rhoella#259): character_order and
 * line_order. Null for a locale the package lacks. */
export function localeLayout(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.localeLayout];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.localeLayout(locale);
}

/** The context transforms for a locale (rhoella/rhoella#256): the
 * usage -> context -> transform map. Null for a locale the package lacks. */
export function contextTransforms(
  locale = "en-US",
): Record<string, Record<string, string>> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.contextTransforms];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, Record<string, string>>);
  }
  return Cldr.contextTransforms(locale);
}

/** One context transform (rhoella/rhoella#256); null when unlisted. */
export function contextTransform(
  locale: string,
  usage: string,
  context: string,
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.contextTransform];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, usage, context) as string | null;
  }
  return Cldr.contextTransform(locale, usage, context);
}

/** The character labels for a locale (rhoella/rhoella#257): the
 * {labels, patterns} record. Null for a locale the package lacks. */
export function characterLabels(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.characterLabels];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.characterLabels(locale);
}

/** One character label (rhoella/rhoella#257); null for an unknown key. */
export function characterLabel(locale: string, key: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.characterLabel];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, key) as string | null;
  }
  return Cldr.characterLabel(locale, key);
}

/** One character-label pattern (rhoella/rhoella#257); null unknown. */
export function characterLabelPattern(locale: string, key: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.characterLabelPattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, key) as string | null;
  }
  return Cldr.characterLabelPattern(locale, key);
}

/** The typographic names for a locale (rhoella/rhoella#258): the
 * axis_names / style_names / feature_names record. Null unknown. */
export function typographicNames(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.typographicNames];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.typographicNames(locale);
}

/** One typographic name (rhoella/rhoella#258): an axis, style or
 * feature code. Null for an unknown code. */
export function typographicName(locale: string, code: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.typographicName];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, code) as string | null;
  }
  return Cldr.typographicName(locale, code);
}

/** The exemplar character sets for a locale (rhoella/rhoella#255): the
 * characters record. Null for a locale the package lacks. */
export function exemplarCharacters(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.exemplarCharacters];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.exemplarCharacters(locale);
}

/** The compact decimal patterns for a locale (rhoella/rhoella#254): the
 * short/long magnitude maps. Null for a locale the package lacks. */
export function compactDecimalFormats(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.compactDecimalFormats];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.compactDecimalFormats(locale);
}

/** One compact decimal pattern (rhoella/rhoella#254); null unknown. */
export function compactDecimalPattern(
  locale: string,
  magnitude: string | number,
  count = "other",
  style = "short",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.compactDecimalPattern];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale, String(magnitude), count, style) as string | null;
  }
  return Cldr.compactDecimalPattern(locale, magnitude, count, style);
}

/** The currency spacing rules for a locale (rhoella/rhoella#260): the
 * before_currency / after_currency records. Null unknown. */
export function currencySpacing(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.currencySpacing];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.currencySpacing(locale);
}

/** The per-numbering-system symbol record for a locale
 * (rhoella/rhoella#262). Null for an unknown system or locale. */
export function numberSymbolsFor(
  locale: string,
  numberingSystem = "latn",
): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.numberSymbolsFor];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale, numberingSystem) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.numberSymbolsFor(locale, numberingSystem);
}

/** The CLDR regional-grouping scope table (rhoella/rhoella#261): the
 * ordered rgPath declarations from the supplemental rgScope.xml. */
export function rgScope(): string[] {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.rgScope];
  if (typeof bound === "function") {
    return JSON.parse(nativeCldrCall(bound) as string) as string[];
  }
  return Cldr.rgScope();
}

// --- the CLDR supplementary register (rhoella/rhoella#495, #498;
// rhoella-cldr 0.2.58) -------------------------------------------------------
//
// Plain code lookups over the six sealed supplemental artifacts: the
// canonical CLDR code (a script code like "Latn", a territory like
// "DE", a calendar id like "gregorian", a language group like "gem")
// or null — no ladder, no fallback.

/** The CLDR script metadata record for a script code (`Latn`): rank,
 * age, sample_char, id_usage, rtl, lb_letters, has_case, shaping_req,
 * ime, density, origin_country, likely_language. Null for an unknown
 * code. The sealed Data-layer record (frozen). */
export function scriptMetadata(script: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.scriptMetadata];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, script) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.scriptMetadata(script);
}

/** The CLDR territory info record for a territory code (`DE`):
 * population, gdp, literacy_percent and the per-language records
 * (population_percent, official_status, writing_percent,
 * literacy_percent). Null for an unknown code. */
export function territoryInfo(territory: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.territoryInfo];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, territory) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.territoryInfo(territory);
}

/** The primary IANA time zone of a territory (`DE` → "Europe/Berlin") —
 * only the eleven territories CLDR names carry one; null otherwise. */
export function primaryZone(territory: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.primaryZone];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, territory) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as string);
  }
  return Cldr.primaryZone(territory);
}

/** The CLDR calendar data record for a calendar id (`gregorian`):
 * calendar_system, inherit_eras and the eras array (code, start, end,
 * aliases). Null for an unknown code. */
export function calendarData(calendar: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.calendarData];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, calendar) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.calendarData(calendar);
}

/** The CLDR code mappings record for a territory or currency code
 * (`AD` → { alpha3, numeric, fips10 }, `ALL` → { numeric }). Null for an
 * unknown code. */
export function codeMappings(code: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.codeMappings];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.codeMappings(code);
}

/** The member codes of a CLDR language group (`gem` → the sorted member
 * languages and nested subgroup ids), or null for an unknown group. */
export function languageGroup(group: string): string[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.languageGroup];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, group) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as string[]);
  }
  return Cldr.languageGroup(group);
}

/** The CLDR language groups a language code belongs to (`en` →
 * ["gmw"]), or null for a code no group lists. */
export function languageGroups(language: string): string[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.languageGroups];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, language) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as string[]);
  }
  return Cldr.languageGroups(language);
}

/** The canonicalized locale id (rhoella/rhoella#215): TR35 Annex C — the
 * syntax canonicalization, the BCP47 legacy-rule replacement, the ordered
 * Alias Rules loop and the Territory Exception. */
export function canonicalLocale(locale = "en-US"): string {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.canonicalLocale];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale) as string;
  }
  return Cldr.canonicalLocale(locale);
}

/** The numbering-system registry record for a code (rhoella/rhoella#218):
 * {type: "numeric", digits} for the numeric systems or
 * {type: "algorithmic", rules} for the algorithmic ones. Null for an
 * unknown code. */
export function numberingSystem(code: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.numberingSystem];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.numberingSystem(code);
}

/** The whole numbering-system registry (rhoella/rhoella#218): the 97 CLDR
 * systems keyed by code (78 numeric, 19 algorithmic). */
export function numberingSystems(): Record<string, Record<string, unknown>> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.numberingSystems];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound) as string;
    return JSON.parse(raw) as Record<string, Record<string, unknown>>;
  }
  return Cldr.numberingSystems();
}

/** The locale's default numbering system (rhoella/rhoella#218): the
 * defaultNumberingSystem id through the locale ladder. Null for a locale
 * the package lacks. */
export function defaultNumberingSystem(locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.defaultNumberingSystem];
  if (typeof bound === "function") {
    return (nativeCldrCall(bound, locale) as string | null) ?? null;
  }
  return Cldr.defaultNumberingSystem(locale);
}

/** The locale's alternative numbering systems (rhoella/rhoella#218): the
 * otherNumberingSystems map (native / traditional / finance). Null for a
 * locale the package lacks. */
export function otherNumberingSystems(locale = "en-US"): Record<string, string> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.otherNumberingSystems];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, string>);
  }
  return Cldr.otherNumberingSystems(locale);
}

/** The territory containment record for a code (rhoella/rhoella#221): the
 * container record — contains, the grouping/deprecated status child lists
 * and is_grouping on the six grouping containers. Null for a code that is
 * not a container. */
export function territoryContainment(code: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.territoryContainment];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.territoryContainment(code);
}

/** The codes a territory container contains (rhoella/rhoella#221): the
 * record's contains list. Null for a code that is not a container. */
export function territoryContains(code: string): string[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.territoryContains];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as string[]);
  }
  return Cldr.territoryContains(code);
}

/** The containers a territory code is contained in (rhoella/rhoella#221):
 * the inverse of the containment map, sorted; empty for a code no
 * container carries. */
export function territoryContainers(code: string): string[] {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.territoryContainers];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string;
    return JSON.parse(raw) as string[];
  }
  return Cldr.territoryContainers(code);
}

/** The Windows time zone mapping for a Windows zone id (rhoella/rhoella#224):
 * the IANA time zone ids for the territory — the territory's entry when
 * present, else the 001 default. Null for an unknown Windows zone name. */
export function windowsZone(windowsId: string, territory = "001"): string[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.windowsZone];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, windowsId, territory) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as string[]);
  }
  return Cldr.windowsZone(windowsId, territory);
}

/** The whole Windows time zone mapping registry (rhoella/rhoella#224):
 * Windows zone name → {territory → [IANA ids]} over the 142 zones. */
export function windowsZones(): Record<string, Record<string, string[]>> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.windowsZones];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound) as string;
    return JSON.parse(raw) as Record<string, Record<string, string[]>>;
  }
  return Cldr.windowsZones();
}

/** The Windows zone name of an IANA time zone id (rhoella/rhoella#224): the
 * reverse of the mapping. Null for an unknown IANA id. */
export function windowsZoneName(ianaId: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.windowsZoneName];
  if (typeof bound === "function") {
    return (nativeCldrCall(bound, ianaId) as string | null) ?? null;
  }
  return Cldr.windowsZoneName(ianaId);
}

/** The subdivision containment record for a code (rhoella/rhoella#227): the
 * container code's contained subdivision codes. Null for an unknown code. */
export function subdivisionContains(code: string): string[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.subdivisionContains];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as string[]);
  }
  return Cldr.subdivisionContains(code);
}

/** The container of a subdivision code (rhoella/rhoella#227): the unique
 * reverse lookup. Null for an unknown subdivision code. */
export function subdivisionContainer(code: string): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.subdivisionContainer];
  if (typeof bound === "function") {
    return (nativeCldrCall(bound, code) as string | null) ?? null;
  }
  return Cldr.subdivisionContainer(code);
}

/** The whole subdivision containment registry (rhoella/rhoella#227): container
 * code → [subdivision codes] over the 413 containers. */
export function subdivisionContainment(): Record<string, string[]> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.subdivisionContainment];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound) as string;
    return JSON.parse(raw) as Record<string, string[]>;
  }
  return Cldr.subdivisionContainment();
}

/** The character fallback record for a code point (rhoella/rhoella#230): the
 * ordered substitute strings for a U+XXXX code point. Null for an unknown
 * code point. */
export function characterFallback(code: string): string[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.characterFallback];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as string[]);
  }
  return Cldr.characterFallback(code);
}

/** The whole character fallback registry (rhoella/rhoella#230): the 169 code
 * points → ordered substitute strings. */
export function characterFallbacks(): Record<string, string[]> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.characterFallbacks];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound) as string;
    return JSON.parse(raw) as Record<string, string[]>;
  }
  return Cldr.characterFallbacks();
}

/** The language-matching data record (rhoella/rhoella#233): the whole baked
 * language-matching resource — paradigm_locales, match_variables,
 * match_variable_regions and the 381 language_match rules. */
export function languageMatching(): Record<string, unknown> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.languageMatching];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound) as string;
    return JSON.parse(raw) as Record<string, unknown>;
  }
  return Cldr.languageMatching();
}

/** The language-matching distance (rhoella/rhoella#233): TR35's matching
 * distance (MD) between a desired and a supported locale over the written
 * language-matching table. */
export function languageMatchDistance(desired: string, supported: string): number {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.languageMatchDistance];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, desired, supported) as number;
  }
  return Cldr.languageMatchDistance(desired, supported);
}

/** The grammatical-features data record (rhoella/rhoella#236): the whole
 * baked grammatical-features resource — the 61 nominal-target locale
 * records, the three derivation records (und, de, fr) and the 55-locale
 * person-list gender policy. */
export function grammaticalData(): Record<string, unknown> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.grammaticalData];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound) as string;
    return JSON.parse(raw) as Record<string, unknown>;
  }
  return Cldr.grammaticalData();
}

/** The nominal grammatical-feature record for a locale (rhoella/rhoella#236):
 * the grammatical_case / grammatical_gender / grammatical_definiteness
 * value lists and the units scope restricted lists, through the locale
 * ladder. Null for an unknown locale. */
export function grammaticalFeatures(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.grammaticalFeatures];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.grammaticalFeatures(locale);
}

/** The grammatical derivation rules for a locale (rhoella/rhoella#236):
 * derive_compound / derive_component — the locale's own record where CLDR
 * carries one (de, fr), else the root und record. */
export function grammaticalDerivations(locale = "en-US"): Record<string, unknown> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.grammaticalDerivations];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string;
    return JSON.parse(raw) as Record<string, unknown>;
  }
  return Cldr.grammaticalDerivations(locale);
}

/** The person-list gender policy for a locale (rhoella/rhoella#236):
 * neutral / mixedNeutral / maleTaints, through the locale ladder. */
export function personListGender(locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.personListGender];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined ? null : raw;
  }
  return Cldr.personListGender(locale);
}

/** The emoji annotation record for one emoji (rhoella/rhoella#239): the
 * {default: [keywords], tts: [name]} record for the emoji — the locale's
 * own annotation map first, then its parent subtag maps (en-AU -> en);
 * null when no candidate carries the key. */
export function emojiAnnotation(
  emoji: string,
  locale = "en-US",
): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.emojiAnnotation];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, emoji, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.emojiAnnotation(emoji, locale);
}

/** The emoji annotation map for a locale (rhoella/rhoella#239): through
 * the subtag ladder; null for a locale the package lacks. */
export function emojiAnnotations(
  locale = "en-US",
): Record<string, Record<string, unknown>> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.emojiAnnotations];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, Record<string, unknown>>);
  }
  return Cldr.emojiAnnotations(locale);
}

/** The whole BCP 47 extension keyword registry (rhoella/rhoella#242). */
export function bcp47Keywords(): Record<string, Record<string, Record<string, unknown>>> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.bcp47Keywords];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound) as string;
    return JSON.parse(raw) as Record<string, Record<string, Record<string, unknown>>>;
  }
  return Cldr.bcp47Keywords();
}

/** The BCP 47 keyword record for a key (rhoella/rhoella#242). */
export function bcp47Keyword(key: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.bcp47Keyword];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, key) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.bcp47Keyword(key);
}

/** The subdivision alias record for a code (rhoella/rhoella#242). */
export function subdivisionAlias(code: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.subdivisionAlias];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.subdivisionAlias(code);
}

/** The time zone alias record for a zone id (rhoella/rhoella#242). */
export function zoneAlias(zoneId: string): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.zoneAlias];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, zoneId) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.zoneAlias(zoneId);
}

/** The person-names record for a locale (rhoella/rhoella#245). */
export function personNames(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.personNames];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.personNames(locale);
}

/** The locale's default name order (rhoella/rhoella#245): "givenFirst"
 * or "surnameFirst". */
export function personNameOrder(locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.personNameOrder];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined ? null : raw;
  }
  return Cldr.personNameOrder(locale);
}

/** One person-name pattern from the locale's graph (rhoella/rhoella#245). */
export function personNamePattern(
  locale = "en-US",
  options: { order?: string; length?: string; usage?: string; formality?: string } = {},
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.personNamePattern];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(
      bound,
      locale,
      options.order ?? null,
      options.length ?? null,
      options.usage ?? null,
      options.formality ?? null,
    ) as string | null;
    return raw === null || raw === undefined ? null : raw;
  }
  return Cldr.personNamePattern(locale, options);
}

/** The Unicode locale extension (-u-) keywords of a locale id
 * (rhoella/rhoella#248). */
export function localeKeywords(locale = "en-US"): Record<string, string | boolean> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.localeKeywords];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, string | boolean>);
  }
  return Cldr.localeKeywords(locale);
}

/** The segmentation metadata for a locale (rhoella/rhoella#249). */
export function segmentations(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.segmentations];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.segmentations(locale);
}

/** The SentenceBreak suppression list for a locale (rhoella/rhoella#249). */
export function sentenceSuppressions(locale = "en-US"): string[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.sentenceSuppressions];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as string[]);
  }
  return Cldr.sentenceSuppressions(locale);
}

/** The unit's grammatical gender (rhoella/rhoella#250). */
export function unitGender(
  unit: string,
  locale = "en-US",
  form: "long" | "short" | "narrow" = "long",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.unitGender];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, unit, locale, form) as string | null;
    return raw === null || raw === undefined ? null : raw;
  }
  return Cldr.unitGender(unit, locale, form);
}

/** The case-qualified unit pattern (rhoella/rhoella#250). */
export function unitGrammaticalPattern(
  unit: string,
  count: string | number,
  grammaticalCase: string,
  locale = "en-US",
  form: "long" | "short" | "narrow" = "long",
): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.unitGrammaticalPattern];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, unit, String(count), locale, form, grammaticalCase) as
      | string
      | null;
    return raw === null || raw === undefined ? null : raw;
  }
  return Cldr.unitGrammaticalPattern(unit, count, grammaticalCase, locale, form);
}

/** The derived emoji annotation record for one emoji (rhoella/rhoella#251). */
export function emojiDerivedAnnotation(
  emoji: string,
  locale = "en-US",
): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.emojiDerivedAnnotation];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, emoji, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.emojiDerivedAnnotation(emoji, locale);
}

/** The derived emoji annotation map for a locale (rhoella/rhoella#251). */
export function emojiDerivedAnnotations(
  locale = "en-US",
): Record<string, Record<string, unknown>> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.emojiDerivedAnnotations];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, Record<string, unknown>>);
  }
  return Cldr.emojiDerivedAnnotations(locale);
}

/** The currency fraction metadata for a code (rhoella/rhoella#193): the
 * resolved record — digits, rounding, cash_digits, cash_rounding. A code
 * the table does not list falls to the default record; never null. */
export function currencyFraction(code: string): Record<string, number> {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.currencyFraction];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, code) as string | null;
    return raw === null || raw === undefined
      ? {}
      : (JSON.parse(raw) as Record<string, number>);
  }
  return Cldr.currencyFraction(code);
}

/** The calendar preference list for a locale (rhoella/rhoella#196): the
 * territory's ordered list of commonly used CLDR calendars. Null for a
 * locale the package lacks. */
export function calendarPreference(locale = "en-US"): string[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.calendarPreference];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined ? null : (JSON.parse(raw) as string[]);
  }
  return Cldr.calendarPreference(locale);
}

/** The hour-cycle preference record for a locale (rhoella/rhoella#196):
 * {preferred, allowed}. Null for a locale the package lacks. */
export function timeData(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.timeData];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.timeData(locale);
}

/** The day-period rule tables for a locale (rhoella/rhoella#199): the
 * {format, selection} record. Null for a locale the package lacks. */
export function dayPeriodRules(locale = "en-US"): Record<string, unknown> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.dayPeriodRules];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>);
  }
  return Cldr.dayPeriodRules(locale);
}

/** The day period for a time of day (rhoella/rhoella#199): a "HH:MM"
 * 24-hour time mapped through the locale's rule table — the fixed `at`
 * points first, then the covering interval; a locale without a rule
 * table takes the TR35 am/pm fallback. */
export function dayPeriod(time: string, locale = "en-US", type = "format"): string {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.dayPeriod];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, String(time), locale, String(type)) as string;
  }
  return Cldr.dayPeriod(time, locale, type);
}

/** The territory unit preference record for a locale (rhoella/rhoella#202):
 * category -> usage -> ranked unit list. Null for a locale the package
 * lacks. */
export function unitPreferences(
  locale = "en-US",
): Record<string, Record<string, Record<string, unknown>[]>> | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.unitPreferences];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, Record<string, Record<string, unknown>[]>>);
  }
  return Cldr.unitPreferences(locale);
}

/** The ranked unit list for a category and usage (rhoella/rhoella#202); a
 * usage name the record lacks truncates at its last dash toward "default"
 * (TR35). An unknown category is loud; an unknown locale is null. */
export function unitPreference(
  category: string,
  locale = "en-US",
  usage = "default",
): Record<string, unknown>[] | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.unitPreference];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, String(category), locale, String(usage)) as
      | string
      | null;
    return raw === null || raw === undefined
      ? null
      : (JSON.parse(raw) as Record<string, unknown>[]);
  }
  return Cldr.unitPreference(category, locale, usage);
}

/** The CLDR parent of a locale (rhoella/rhoella#206): the explicit
 * parentLocale override, else the nonlikelyScript rule, else the default
 * truncation. Always a string (the chain reaches und). */
export function parentLocale(locale = "en-US"): string {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.parentLocale];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, locale) as string;
  }
  return Cldr.parentLocale(locale);
}

/** The collation-component parent override of a locale
 * (rhoella/rhoella#206), or null. */
export function collationParent(locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.collationParent];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null | undefined;
    return raw === null || raw === undefined ? null : raw;
  }
  return Cldr.collationParent(locale);
}

/** The CLDR likely subtags for a locale (rhoella/rhoella#209): TR35's Add
 * Likely Subtags — the most likely full lang-Script-Region form, or null
 * when no lookup entry matches. */
export function maximizeLocale(locale = "en-US"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.maximizeLocale];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale) as string | null | undefined;
    return raw === null || raw === undefined ? null : raw;
  }
  return Cldr.maximizeLocale(locale);
}

/** The CLDR likely subtags minimized (rhoella/rhoella#209): TR35's Remove
 * Likely Subtags — favor "region" (default) or "script". */
export function minimizeLocale(locale = "en-US", favor = "region"): string | null {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.minimizeLocale];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, locale, String(favor)) as string | null | undefined;
    return raw === null || raw === undefined ? null : raw;
  }
  return Cldr.minimizeLocale(locale, favor);
}

/** Join already-localized items with the locale's baked listPattern
 * (the host localizes; rhoella only joins). */
export function list(
  items: unknown[],
  options: { locale?: string; conj?: string; style?: string } = {},
): string {
  const native = nativeCldr();
  if (native) {
    return nativeCldrCall(
      native.list,
      JSON.stringify(items),
      options.locale ?? "en-US",
      options.conj ?? "and",
      options.style ?? "standard",
    ) as string;
  }
  return Cldr.list(items, options);
}

// The sealed-package loader and the evaluator namespaces.
export { Cldr, CldrError, useCldrData, clearCldrData, cldrDataAvailable, LIST_TYPES };
export type { CldrReader };
export { PluralRules, RULES as PLURAL_RULES_OVERRIDE } from "./plural-rules.js";
export {
  UnsupportedRuleError,
  Rule as RbnfRule,
  RuleSet as RbnfRuleSet,
  Group as RbnfGroup,
  tokenize as rbnfTokenize,
  stripName as rbnfStripName,
} from "./rbnf.js";
export type { RbnfNode };

/** The RBNF evaluator namespace (the reference: Rhoella::Rbnf). */
export const Rbnf = {
  UnsupportedRuleError,
  Rule,
  RuleSet,
  Group,
  tokenize,
  stripName,
} as const;
export * from "./collation.js";

/** Unicode text segmentation (rhoella/rhoella#442): the UAX #29
 * grapheme / word / sentence boundaries and the UAX #14 line-break
 * opportunities over the sealed CLDR segmentation rule chains and the
 * UCD 18.0.0 property tables (segmentation.ts — the port of the Ruby
 * reference; boundaries are Unicode code point offsets). */
export {
  graphemeBoundaries,
  wordBoundaries,
  sentenceBoundaries,
  lineBreakOpportunities,
  segment,
} from "./segmentation.js";
export type { SegmentationRulesArtifact, UnicodePropertiesArtifact } from "./segmentation.js";

/** CLDR unit conversion (rhoella/rhoella#445): convertUnit,
 * convertUnitToParts, convertUnitToPreferred and unitQuantity over the
 * sealed unit-conversion tables and the locale unit preferences
 * (unit_conversion.ts — the port of the Ruby reference). */
export {
  convertUnit,
  convertUnitToParts,
  convertUnitToPreferred,
  unitQuantity,
  UnitConversionError,
  UnknownUnitError,
  IncompatibleUnitsError,
} from "./unit_conversion.js";
export type {
  UnitValue,
  UnitPart,
  PreferredUnit,
  PreferredUnitOptions,
} from "./unit_conversion.js";

/** CLDR transforms (rhoella/rhoella#445): the transform catalogue
 * (transforms), the alias resolution (transformLookup) and the rule
 * engine (transliterate) over the sealed transform rules and Unicode
 * property tables (transforms.ts — the port of the Ruby reference). */
export {
  transforms,
  transformLookup,
  transliterate,
  TransformsError,
  UnknownTransformError,
  UnsupportedTransformError,
} from "./transforms.js";
export type { TransformInfo, TransformLookupResult } from "./transforms.js";

/** The punctuation profile for a locale (rhoella#90): the construct-typed
 * l10n config — marks, terminator placement, nesting by content,
 * boundary-class spacing. `variant` selects one of the locale's
 * traditions; the default is the profile's own default variant. Raises
 * PunctuationError for a locale or variant the profiles lack, naming what
 * is available. Config only: the renderer realizes the text. */
export function punctuation(locale: string, variant?: string): Record<string, unknown> {
  return punctuationProfile(locale, variant);
}

export {
  PunctuationError,
  punctuationCanonicalJson,
  punctuationLocales,
  punctuationMetadata,
  punctuationResolve,
  punctuationVariants,
  punctuationProfile,
  punctuationProfileDigest,
  punctuationVerify,
} from "./punctuation.js";

export { mf2Format, mf2FormatParts, Mf2SyntaxError, Mf2DataModelError, Mf2FormatError } from "./mf2.js";
export type {
  Mf2HostContext,
  Mf2HostHandler,
  Mf2HostOperand,
  Mf2HostOption,
  Mf2HostValue,
  Mf2Issue,
  Mf2Options,
  Mf2Part,
} from "./mf2.js";

export * from "./cst.js";

import { caseMap as pureCaseMap } from "./case_map.js";
import {
  qaCatalog as pureQaCatalog,
  diffCatalog as pureDiffCatalog,
  pseudoLocalize as purePseudoLocalize,
} from "./catalog.js";
import type { CaseMapType } from "./case_map.js";
import type { QaFinding, CatalogChange } from "./catalog.js";

/** Unicode 18.0.0 locale-aware case mapping (rhoella/rhoella#495, #496):
 * caseMap(text, locale, kind) — upper / lower / title / fold over the
 * sealed casing.json tables (case_map.ts — the port of the Ruby
 * reference). Routes through the native core when the napi addon is
 * active; the pure-TS implementation is the fallback. An unknown kind
 * throws RangeError on both lanes (the native lane delegates the kind
 * validation to the pure path so the error class is the same). */
export function caseMap(
  text: string,
  locale: string | null = null,
  kind: CaseMapType | string = "upper",
): string {
  if (kind !== "upper" && kind !== "lower" && kind !== "title" && kind !== "fold") {
    return pureCaseMap(text, locale, kind);
  }
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.caseMap];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, text, locale, kind) as string;
  }
  return pureCaseMap(text, locale, kind);
}

/** The localization workflow toolkit (rhoella/rhoella#495, #497):
 * qaCatalog (compare a translation catalog with its source),
 * diffCatalog (changes between two catalog versions) and pseudoLocalize
 * (catalog.ts — the port of the Ruby reference). Each routes through the
 * native core when the napi addon is active; the pure-TS implementation
 * is the fallback. The native binding returns the core's report object
 * `{source, target, findings, summary}` / `{old, new, changes, summary}`
 * — these host surfaces return the findings / changes arrays (the
 * reference and pure-TS shapes). */
export function qaCatalog(
  sourceText: string,
  targetText: string,
  sourceLocale: string | null = null,
  targetLocale: string | null = null,
): QaFinding[] {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.qaCatalog];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(
      bound,
      sourceText,
      targetText,
      sourceLocale,
      targetLocale,
    ) as string;
    return (JSON.parse(raw) as { findings: QaFinding[] }).findings;
  }
  return pureQaCatalog(sourceText, targetText, sourceLocale, targetLocale);
}

export function diffCatalog(oldText: string, newText: string): CatalogChange[] {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.diffCatalog];
  if (typeof bound === "function") {
    const raw = nativeCldrCall(bound, oldText, newText) as string;
    return (JSON.parse(raw) as { changes: CatalogChange[] }).changes;
  }
  return pureDiffCatalog(oldText, newText);
}

export function pseudoLocalize(text: string): string {
  const native = nativeCldr() as
    | Record<string, ((...args: unknown[]) => unknown) | undefined>
    | null;
  const bound = native?.[NATIVE_CLDR_METHODS.pseudoLocalize];
  if (typeof bound === "function") {
    return nativeCldrCall(bound, text) as string;
  }
  return purePseudoLocalize(text);
}

export type { CaseMapType } from "./case_map.js";
export type { QaFinding, CatalogChange } from "./catalog.js";
