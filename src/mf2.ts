/**
 * MessageFormat 2 — the full specification (rhoella/rhoella#269, #405).
 *
 * MF2 sits BESIDE the Fluent engine: separate entry points, no change
 * to the Fluent path. This module is the TypeScript port of the Ruby
 * reference (`reference/ruby/rhoella/mf2.rb`), which is the arbiter:
 * the same grammar (message.abnf), the same data-model validation, the
 * same default functions (`:string` `:number` `:integer` `:percent`
 * `:offset` `:currency` `:date` `:time` `:datetime` + rhoella's RBNF
 * `:spellout`/`:ordinal`), the same `.match` selection, the same
 * Default Bidi Strategy, the same fallback shapes and the same error
 * list — replaying the shared oracle (`fixtures/mf2-oracle.json`,
 * version 2).
 */
import { FluentError } from "./errors.js";
import {
  calendarSymbols,
  currencyFraction,
  currencyName,
  currencySymbol,
  datePattern,
  dateSkeleton,
  localeLayout,
  maximizeLocale,
  numberFormat,
  pluralCategory,
  spellout,
  ordinal,
  type RhoellaFunction,
} from "./index.js";

export class Mf2SyntaxError extends FluentError {}

/** A well-formed message that violates the data model; `type` is the
 * specification's hyphenated error name. */
export class Mf2DataModelError extends Mf2SyntaxError {
  readonly type: string;
  constructor(type: string, message: string) {
    super(message);
    this.type = type;
  }
}

/** One recoverable error emitted while selecting or formatting. */
export interface Mf2Issue {
  type: string;
  message: string;
}

export interface Mf2Options {
  /** "default" (the Default Bidi Strategy) or "none". */
  bidiIsolation?: "default" | "none";
  /** An array the emitted recoverable errors are appended to. */
  errors?: Mf2Issue[];
  /** A host function registry extending the default registry: a legacy
   * `RhoellaFunction` (strings in, string out) or a value-returning
   * `Mf2HostHandler` (the Ruby/Python `resolve` contract, rhoella/rhoella#411). */
  functions?: Record<string, RhoellaFunction | Mf2HostHandler>;
}

/** The operand a host handler resolves (the Ruby/Python handler contract). */
export type Mf2HostOperand =
  | { kind: "host"; value: Mf2HostValue }
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "unknown"; value: string }
  | { kind: "fallback"; source: string };

/** One option as a host handler sees it: the resolved value and whether it
 * was written as a literal. */
export interface Mf2HostOption {
  value: string | number | boolean;
  literal: boolean;
}

/** The context a host handler resolves in: the locale and `emit`. */
export interface Mf2HostContext {
  readonly locale: string;
  emit(type: string, message: string): void;
}

/** A value a host function resolves to (the Ruby `Rhoella::MF2::Value` /
 * Python `_Value` contract): formatting, the selection hooks and the
 * direction. Throw `Mf2FormatError` from `format` for a format error. */
export interface Mf2HostValue {
  /** The value used when this value is an option value. */
  unwrap?(): string | number | boolean;
  /** The formatted text. */
  format(locale: string): string;
  /** The part type (default "string"); `parts` defaults to one part
   * `{ type, value }` carrying the formatted text. */
  type?: string;
  parts?(locale: string): Mf2Part[];
  selectable?(): boolean;
  matches?(key: string): boolean;
  betterThan?(k1: string, k2: string): boolean;
  /** "ltr" | "rtl" | "auto" (unknown); undefined is unknown. */
  direction?(): "ltr" | "rtl" | "auto";
}

/** A value-returning MF2 host handler: return null for the fallback (after
 * emitting through `ctx`). */
export interface Mf2HostHandler {
  resolve(
    operand: Mf2HostOperand | null,
    options: Record<string, Mf2HostOption>,
    ctx: Mf2HostContext,
  ): Mf2HostValue | null;
}

/** A format-time failure raised by a host value's `format` (the Ruby
 * FormatError): the type is emitted and the expression falls back. */
export class Mf2FormatError extends FluentError {
  constructor(
    readonly mf2FormatError: string,
    message: string,
  ) {
    super(message);
  }
}

function isHostHandler(fn: RhoellaFunction | Mf2HostHandler): fn is Mf2HostHandler {
  return typeof fn === "object" && fn !== null && typeof (fn as Mf2HostHandler).resolve === "function";
}

export type Mf2Part = Record<string, unknown>;

// ---- the AST ---------------------------------------------------------------

type Operand = { kind: "variable"; value: string } | { kind: "literal"; value: string };
type OptValue = { kind: "literal"; value: string } | { kind: "variable"; value: string };
interface Opt {
  name: string;
  value: OptValue;
}
interface FnRef {
  name: string;
  options: Opt[];
}
interface Attribute {
  name: string;
  value: string | null;
}
interface Expr {
  operand: Operand | null;
  fn: FnRef | null;
  attributes: Attribute[];
}
type MarkupKind = "open" | "close" | "standalone";
interface Markup {
  kind: MarkupKind;
  name: string;
  options: Opt[];
  attributes: Attribute[];
}
type Placeholder = { kind: "expr"; expr: Expr } | { kind: "markup"; markup: Markup };
type Element = { kind: "text"; value: string } | { kind: "placeholder"; placeholder: Placeholder };
type Declaration =
  | { kind: "input"; name: string; expr: Expr }
  | { kind: "local"; name: string; expr: Expr };
type Key = { kind: "catchall" } | { kind: "literal"; value: string };
interface Variant {
  keys: Key[];
  pattern: Element[];
}
type Body =
  | { kind: "pattern"; pattern: Element[] }
  | { kind: "select"; selectors: string[]; variants: Variant[] };
interface Message {
  declarations: Declaration[];
  body: Body;
}

// ---- character classes (message.abnf) ---------------------------------------

function isWs(c: string): boolean {
  return c === " " || c === "\t" || c === "\r" || c === "\n" || c === "\u3000";
}

function isBidi(cp: number): boolean {
  return cp === 0x061c || cp === 0x200e || cp === 0x200f || (cp >= 0x2066 && cp <= 0x2069);
}

function isNameStart(cp: number): boolean {
  return (
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    cp === 0x2b ||
    cp === 0x5f ||
    (cp >= 0xa1 && cp <= 0x61b) ||
    (cp >= 0x61d && cp <= 0x167f) ||
    (cp >= 0x1681 && cp <= 0x1fff) ||
    (cp >= 0x200b && cp <= 0x200d) ||
    (cp >= 0x2010 && cp <= 0x2027) ||
    (cp >= 0x2030 && cp <= 0x205e) ||
    (cp >= 0x2060 && cp <= 0x2065) ||
    (cp >= 0x206a && cp <= 0x2fff) ||
    (cp >= 0x3001 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfdcf) ||
    (cp >= 0xfdf0 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x1fffd) ||
    (cp >= 0x20000 && cp <= 0x2fffd) ||
    (cp >= 0x30000 && cp <= 0x3fffd) ||
    (cp >= 0x40000 && cp <= 0x4fffd) ||
    (cp >= 0x50000 && cp <= 0x5fffd) ||
    (cp >= 0x60000 && cp <= 0x6fffd) ||
    (cp >= 0x70000 && cp <= 0x7fffd) ||
    (cp >= 0x80000 && cp <= 0x8fffd) ||
    (cp >= 0x90000 && cp <= 0x9fffd) ||
    (cp >= 0xa0000 && cp <= 0xafffd) ||
    (cp >= 0xb0000 && cp <= 0xbfffd) ||
    (cp >= 0xc0000 && cp <= 0xcfffd) ||
    (cp >= 0xd0000 && cp <= 0xdfffd) ||
    (cp >= 0xe0000 && cp <= 0xefffd) ||
    (cp >= 0xf0000 && cp <= 0xffffd) ||
    (cp >= 0x100000 && cp <= 0x10fffd)
  );
}

function isNameChar(cp: number): boolean {
  return isNameStart(cp) || (cp >= 0x30 && cp <= 0x39) || cp === 0x2d || cp === 0x2e;
}

function isSimpleStart(cp: number): boolean {
  if (cp === 0) return false;
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x20 || cp === 0x2e || cp === 0x3000) return false;
  if (cp === 0x5c || cp === 0x7b || cp === 0x7d) return false;
  return true;
}

function isEscape(c: string): boolean {
  return c === "\\" || c === "{" || c === "|" || c === "}";
}

function canonicalKey(text: string): string {
  return /^[\x00-\x7f]*$/.test(text) ? text : text.normalize("NFC");
}

function escapeLiteral(value: string): string {
  let out = "";
  for (const c of value) {
    if (c === "\\" || c === "|") out += "\\";
    out += c;
  }
  return out;
}

function fallbackSource(expr: Expr): string {
  if (expr.fn !== null) {
    if (expr.operand === null) return `:${expr.fn.name}`;
    if (expr.operand.kind === "variable") return `$${expr.operand.value}`;
    return `|${escapeLiteral(expr.operand.value)}|`;
  }
  if (expr.operand === null) return "�";
  if (expr.operand.kind === "variable") return `$${expr.operand.value}`;
  return `|${escapeLiteral(expr.operand.value)}|`;
}

// ---- the parser -------------------------------------------------------------

class Parser {
  private pos = 0;

  constructor(private readonly s: string) {}

  parse(): Message {
    const message = this.parseMessage();
    validate(message);
    return message;
  }

  private fail(message: string): never {
    throw new Mf2SyntaxError(`mf2: ${message} at ${this.pos}`);
  }

  private cpAt(pos: number): number {
    if (pos >= this.s.length) return -1;
    return this.s.codePointAt(pos) as number;
  }

  private cpLen(cp: number): number {
    return cp > 0xffff ? 2 : 1;
  }

  private skipO(): void {
    for (;;) {
      const cp = this.cpAt(this.pos);
      if (cp === -1) return;
      const ch = String.fromCodePoint(cp);
      if (isWs(ch) || isBidi(cp)) this.pos += this.cpLen(cp);
      else return;
    }
  }

  private skipBidi(): void {
    for (;;) {
      const cp = this.cpAt(this.pos);
      if (cp === -1 || !isBidi(cp)) return;
      this.pos += this.cpLen(cp);
    }
  }

  /** s = *bidi ws o — at least one whitespace character. */
  private skipS(): boolean {
    const save = this.pos;
    this.skipBidi();
    const cp = this.cpAt(this.pos);
    if (cp !== -1 && isWs(String.fromCodePoint(cp))) {
      this.pos += this.cpLen(cp);
      this.skipO();
      return true;
    }
    this.pos = save;
    return false;
  }

  private identifierAhead(): boolean {
    let i = this.pos;
    for (;;) {
      const cp = this.cpAt(i);
      if (cp === -1) return false;
      if (isBidi(cp)) i += this.cpLen(cp);
      else return isNameStart(cp);
    }
  }

  private parseName(): string {
    this.skipBidi();
    const start = this.pos;
    const cp = this.cpAt(this.pos);
    if (cp === -1 || !isNameStart(cp)) this.fail("expected an identifier");
    this.pos += this.cpLen(cp);
    for (;;) {
      const next = this.cpAt(this.pos);
      if (next !== -1 && isNameChar(next)) this.pos += this.cpLen(next);
      else break;
    }
    const name = this.s.slice(start, this.pos);
    this.skipBidi();
    return name;
  }

  private parseIdentifier(): string {
    const first = this.parseName();
    if (this.s[this.pos] === ":") {
      this.pos += 1;
      return `${first}:${this.parseName()}`;
    }
    return first;
  }

  private parseVariableRef(): string {
    if (this.s[this.pos] !== "$") this.fail("expected $");
    this.pos += 1;
    return this.parseName();
  }

  private parseQuotedLiteral(): string {
    this.pos += 1; // |
    let out = "";
    while (this.pos < this.s.length) {
      const c = this.s[this.pos];
      if (c === "|") {
        this.pos += 1;
        return out;
      }
      if (c === "\\") {
        const next = this.s[this.pos + 1];
        if (next === undefined || !isEscape(next)) this.fail("invalid escape");
        out += next;
        this.pos += 2;
      } else if (c === "\0") {
        this.fail("NULL in a literal");
      } else {
        out += c;
        this.pos += 1;
      }
    }
    this.fail("unterminated quoted literal");
  }

  private parseUnquotedLiteral(): string {
    const start = this.pos;
    for (;;) {
      const cp = this.cpAt(this.pos);
      if (cp !== -1 && isNameChar(cp)) this.pos += this.cpLen(cp);
      else break;
    }
    if (this.pos === start) this.fail("expected a literal");
    return this.s.slice(start, this.pos);
  }

  private parseLiteralValue(): string {
    const c = this.s[this.pos];
    if (c === "|") return this.parseQuotedLiteral();
    const cp = this.cpAt(this.pos);
    if (cp !== -1 && isNameChar(cp)) return this.parseUnquotedLiteral();
    return this.fail("expected a literal");
  }

  private parseOperand(): Operand {
    const c = this.s[this.pos];
    if (c === "$") return { kind: "variable", value: this.parseVariableRef() };
    if (c === "|") return { kind: "literal", value: this.parseQuotedLiteral() };
    const cp = this.cpAt(this.pos);
    if (cp !== -1 && isNameChar(cp)) return { kind: "literal", value: this.parseUnquotedLiteral() };
    return this.fail("expected a literal or a variable");
  }

  private parseOptionValue(): OptValue {
    const c = this.s[this.pos];
    if (c === "$") return { kind: "variable", value: this.parseVariableRef() };
    if (c === "|") return { kind: "literal", value: this.parseQuotedLiteral() };
    const cp = this.cpAt(this.pos);
    if (cp !== -1 && isNameChar(cp)) return { kind: "literal", value: this.parseUnquotedLiteral() };
    return this.fail("expected an option value");
  }

  private parseOption(): Opt {
    const name = this.parseIdentifier();
    this.skipO();
    if (this.s[this.pos] !== "=") this.fail("expected =");
    this.pos += 1;
    this.skipO();
    return { name, value: this.parseOptionValue() };
  }

  private parseFunction(): FnRef {
    if (this.s[this.pos] !== ":") this.fail("expected :");
    this.pos += 1;
    const name = this.parseIdentifier();
    const options: Opt[] = [];
    for (;;) {
      const save = this.pos;
      if (this.skipS() && this.identifierAhead()) options.push(this.parseOption());
      else {
        this.pos = save;
        break;
      }
    }
    return { name, options };
  }

  private parseAttribute(): Attribute {
    if (this.s[this.pos] !== "@") this.fail("expected @");
    this.pos += 1;
    const name = this.parseIdentifier();
    const save = this.pos;
    this.skipO();
    if (this.s[this.pos] === "=") {
      this.pos += 1;
      this.skipO();
      return { name, value: this.parseLiteralValue() };
    }
    this.pos = save;
    return { name, value: null };
  }

  private parseAttributes(): Attribute[] {
    const attrs: Attribute[] = [];
    for (;;) {
      const save = this.pos;
      if (!this.skipS()) break;
      if (this.s[this.pos] === "@") attrs.push(this.parseAttribute());
      else {
        this.pos = save;
        break;
      }
    }
    return attrs;
  }

  private parseMarkup(sigil: string): Markup {
    const name = this.parseIdentifier();
    const options: Opt[] = [];
    const attributes: Attribute[] = [];
    for (;;) {
      const save = this.pos;
      if (!this.skipS()) break;
      if (this.s[this.pos] === "@") attributes.push(this.parseAttribute());
      else if (this.identifierAhead()) options.push(this.parseOption());
      else {
        this.pos = save;
        break;
      }
    }
    this.skipO();
    let kind: MarkupKind = sigil === "/" ? "close" : "open";
    if (sigil === "#" && this.s[this.pos] === "/") {
      this.pos += 1;
      kind = "standalone";
    }
    if (this.s[this.pos] !== "}") this.fail("expected }");
    this.pos += 1;
    return { kind, name, options, attributes };
  }

  private parseExpression(): Placeholder {
    if (this.s[this.pos] !== "{") this.fail("expected {");
    this.pos += 1;
    this.skipO();
    const c = this.s[this.pos];
    if (c === "#" || c === "/") {
      this.pos += 1;
      return { kind: "markup", markup: this.parseMarkup(c) };
    }
    if (c === ":") {
      const fn = this.parseFunction();
      const attributes = this.parseAttributes();
      this.skipO();
      if (this.s[this.pos] !== "}") this.fail("expected }");
      this.pos += 1;
      return { kind: "expr", expr: { operand: null, fn, attributes } };
    }
    const operand = this.parseOperand();
    let fn: FnRef | null = null;
    const attributes: Attribute[] = [];
    for (;;) {
      const save = this.pos;
      if (!this.skipS()) break;
      const ch = this.s[this.pos];
      if (ch === ":" && fn === null) fn = this.parseFunction();
      else if (ch === "@") attributes.push(this.parseAttribute());
      else {
        this.pos = save;
        break;
      }
    }
    this.skipO();
    if (this.s[this.pos] !== "}") this.fail("expected }");
    this.pos += 1;
    return { kind: "expr", expr: { operand, fn, attributes } };
  }

  private parsePattern(quoted: boolean): Element[] {
    const elements: Element[] = [];
    let buffer = "";
    while (this.pos < this.s.length) {
      const c = this.s[this.pos];
      if (c === "\\") {
        const next = this.s[this.pos + 1];
        if (next === undefined || !isEscape(next)) this.fail("invalid escape");
        buffer += next;
        this.pos += 2;
      } else if (quoted && this.s.startsWith("}}", this.pos)) {
        this.pos += 2;
        if (buffer.length > 0) elements.push({ kind: "text", value: buffer });
        return elements;
      } else if (c === "{") {
        if (buffer.length > 0) {
          elements.push({ kind: "text", value: buffer });
          buffer = "";
        }
        elements.push({ kind: "placeholder", placeholder: this.parseExpression() });
      } else if (c === "}") {
        this.fail("unexpected }");
      } else if (c === "\0") {
        this.fail("NULL in text");
      } else {
        buffer += c;
        this.pos += 1;
      }
    }
    if (quoted) this.fail("unclosed {{...}} pattern");
    if (buffer.length > 0) elements.push({ kind: "text", value: buffer });
    return elements;
  }

  private parseQuotedPattern(): Element[] {
    if (!this.s.startsWith("{{", this.pos)) this.fail("expected {{");
    this.pos += 2;
    return this.parsePattern(true);
  }

  private parseInputDeclaration(): Declaration {
    this.pos += 6;
    this.skipO();
    if (this.s[this.pos] !== "{") this.fail("expected { after .input");
    const placeholder = this.parseExpression();
    if (placeholder.kind !== "expr" || placeholder.expr.operand === null || placeholder.expr.operand.kind !== "variable") {
      this.fail(".input requires a variable expression");
    }
    return { kind: "input", name: placeholder.expr.operand.value, expr: placeholder.expr };
  }

  private parseLocalDeclaration(): Declaration {
    this.pos += 6;
    if (!this.skipS()) this.fail("expected whitespace after .local");
    const name = this.parseVariableRef();
    this.skipO();
    if (this.s[this.pos] !== "=") this.fail("expected = after the local variable");
    this.pos += 1;
    this.skipO();
    if (this.s[this.pos] !== "{") this.fail("expected { after =");
    const placeholder = this.parseExpression();
    if (placeholder.kind !== "expr") this.fail("expected an expression");
    return { kind: "local", name, expr: placeholder.expr };
  }

  private parseVariant(): Variant {
    const keys: Key[] = [];
    for (;;) {
      const c = this.s[this.pos];
      if (c === "*") {
        this.pos += 1;
        keys.push({ kind: "catchall" });
      } else if (c === "|") {
        keys.push({ kind: "literal", value: this.parseQuotedLiteral() });
      } else {
        const cp = this.cpAt(this.pos);
        if (cp !== -1 && isNameChar(cp)) keys.push({ kind: "literal", value: this.parseUnquotedLiteral() });
        else this.fail("expected a variant key");
      }
      const save = this.pos;
      if (!this.skipS()) {
        this.pos = save;
        break;
      }
      const nxt = this.s[this.pos];
      const ncp = this.cpAt(this.pos);
      if (!(nxt === "*" || nxt === "|" || (ncp !== -1 && isNameChar(ncp)))) {
        this.pos = save;
        break;
      }
    }
    this.skipO();
    const pattern = this.parseQuotedPattern();
    return { keys, pattern };
  }

  private parseMatcher(): { selectors: string[]; variants: Variant[] } {
    this.pos += 6;
    const selectors: string[] = [];
    for (;;) {
      const save = this.pos;
      if (!this.skipS()) {
        this.pos = save;
        break;
      }
      if (this.s[this.pos] === "$") selectors.push(this.parseVariableRef());
      else {
        this.pos = save;
        break;
      }
    }
    if (selectors.length === 0) this.fail(".match requires a selector");
    if (!this.skipS()) this.fail("expected a variant");
    const variants = [this.parseVariant()];
    for (;;) {
      this.skipO();
      if (this.pos >= this.s.length) break;
      variants.push(this.parseVariant());
    }
    return { selectors, variants };
  }

  private complexAhead(): boolean {
    return (
      this.s.startsWith("{{", this.pos) ||
      this.s.startsWith(".input", this.pos) ||
      this.s.startsWith(".local", this.pos) ||
      this.s.startsWith(".match", this.pos)
    );
  }

  private parseSimple(): Message {
    let i = this.pos;
    for (;;) {
      const cp = this.cpAt(i);
      if (cp === -1) break;
      const ch = String.fromCodePoint(cp);
      if (isWs(ch) || isBidi(cp)) i += this.cpLen(cp);
      else break;
    }
    if (i >= this.s.length) {
      const text = this.s;
      return {
        declarations: [],
        body: { kind: "pattern", pattern: text.length === 0 ? [] : [{ kind: "text", value: text }] },
      };
    }
    const cp = this.cpAt(i);
    const first = String.fromCodePoint(cp);
    const nextCp = this.cpAt(i + this.cpLen(cp));
    const valid =
      first === "{" ||
      (first === "\\" && nextCp !== -1 && isEscape(String.fromCodePoint(nextCp))) ||
      (first !== "{" && first !== "\\" && isSimpleStart(cp));
    if (!valid) this.fail("invalid start of message");
    this.pos = 0;
    return { declarations: [], body: { kind: "pattern", pattern: this.parsePattern(false) } };
  }

  private parseComplex(): Message {
    const declarations: Declaration[] = [];
    for (;;) {
      if (this.s.startsWith(".input", this.pos)) declarations.push(this.parseInputDeclaration());
      else if (this.s.startsWith(".local", this.pos)) declarations.push(this.parseLocalDeclaration());
      else break;
      this.skipO();
    }
    let body: Body;
    if (this.s.startsWith("{{", this.pos)) {
      body = { kind: "pattern", pattern: this.parseQuotedPattern() };
    } else if (this.s.startsWith(".match", this.pos)) {
      const { selectors, variants } = this.parseMatcher();
      body = { kind: "select", selectors, variants };
    } else {
      return this.fail("expected {{...}} or .match");
    }
    this.skipO();
    if (this.pos < this.s.length) this.fail("unexpected trailing content");
    return { declarations, body };
  }

  private parseMessage(): Message {
    const save = this.pos;
    this.skipO();
    if (this.complexAhead()) return this.parseComplex();
    this.pos = save;
    return this.parseSimple();
  }
}

// ---- the data model validation (errors.md) ----------------------------------

function dataModel(type: string, detail: string): Mf2DataModelError {
  return new Mf2DataModelError(type, `${type}: ${detail}`);
}

function checkOptionNames(options: Opt[] | null): void {
  if (options === null) return;
  const seen = new Set<string>();
  for (const option of options) {
    if (seen.has(option.name)) throw dataModel("duplicate-option-name", "an option name is used twice");
    seen.add(option.name);
  }
}

function checkPatternOptions(pattern: Element[]): void {
  for (const element of pattern) {
    if (element.kind !== "placeholder") continue;
    const ph = element.placeholder;
    if (ph.kind === "expr") checkOptionNames(ph.expr.fn?.options ?? null);
    else checkOptionNames(ph.markup.options);
  }
}

function validate(message: Message): void {
  const declared = new Set<string>();
  const annotated = new Set<string>();
  const seenRefs = new Set<string>();

  for (const declaration of message.declarations) {
    const isInput = declaration.kind === "input";
    const name = declaration.name;
    const expr = declaration.expr;
    const key = canonicalKey(name);
    if (declared.has(key) || seenRefs.has(key)) {
      throw dataModel("duplicate-declaration", `variable $${name} is declared more than once`);
    }
    declared.add(key);
    const annotatedByOperand =
      !isInput && expr.operand !== null && expr.operand.kind === "variable" && annotated.has(canonicalKey(expr.operand.value));
    if (expr.fn !== null || annotatedByOperand) annotated.add(key);

    checkOptionNames(expr.fn?.options ?? null);

    const own = new Set<string>();
    if (!isInput && expr.operand !== null && expr.operand.kind === "variable") own.add(canonicalKey(expr.operand.value));
    if (expr.fn !== null) {
      for (const option of expr.fn.options) {
        if (option.value.kind === "variable") own.add(canonicalKey(option.value.value));
      }
    }
    if (own.has(key)) {
      throw dataModel("duplicate-declaration", `variable $${name} refers to itself in its declaration`);
    }
    for (const ref of own) seenRefs.add(ref);
  }

  if (message.body.kind === "pattern") {
    checkPatternOptions(message.body.pattern);
    return;
  }
  const { selectors, variants } = message.body;
  for (const selector of selectors) {
    if (!annotated.has(canonicalKey(selector))) {
      throw dataModel("missing-selector-annotation", `selector $${selector} has no function annotation`);
    }
  }
  const seenVariants = new Set<string>();
  let fallback = false;
  for (const variant of variants) {
    if (variant.keys.length !== selectors.length) {
      throw dataModel("variant-key-mismatch", `a variant has ${variant.keys.length} key(s) for ${selectors.length} selector(s)`);
    }
    const keyList = variant.keys
      .map((k) => (k.kind === "catchall" ? "*" : `|${canonicalKey(k.value)}`))
      .join("\u0000");
    if (seenVariants.has(keyList)) throw dataModel("duplicate-variant", "two variants share the same keys");
    seenVariants.add(keyList);
    if (variant.keys.every((k) => k.kind === "catchall")) fallback = true;
    checkPatternOptions(variant.pattern);
  }
  if (!fallback) throw dataModel("missing-fallback-variant", "no variant has only catch-all keys");
}

// ---- the decimal arithmetic -------------------------------------------------

/** An exact decimal: sign × digits × 10^exp; digits MSB-first, no
 * leading/trailing zeros (zero = empty). */
interface Dec {
  neg: boolean;
  digits: number[];
  exp: number;
}

function decZero(): Dec {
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

function decParse(text: string): Dec | null {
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

function decFromNumber(value: number): Dec {
  if (!Number.isFinite(value)) return decZero();
  return decParse(String(value)) ?? decZero();
}

function decIsZero(d: Dec): boolean {
  return d.digits.length === 0;
}

function decIsNegative(d: Dec): boolean {
  return d.neg && d.digits.length > 0;
}

function decIsInteger(d: Dec): boolean {
  return d.digits.length === 0 || d.exp >= 0;
}

function decAbs(d: Dec): Dec {
  return { neg: false, digits: d.digits, exp: d.exp };
}

function decNegated(d: Dec): Dec {
  if (d.digits.length === 0) return d;
  return { neg: !d.neg, digits: d.digits, exp: d.exp };
}

function decMulPow10(d: Dec, k: number): Dec {
  if (d.digits.length === 0) return d;
  return { neg: d.neg, digits: d.digits, exp: d.exp + k };
}

function decToInt(d: Dec): number | null {
  if (d.digits.length === 0) return 0;
  if (d.exp < 0) return null;
  const value = Number(digitsToString(d.digits) + "0".repeat(d.exp));
  if (!Number.isSafeInteger(value)) return null;
  return d.neg ? -value : value;
}

function decAdd(a: Dec, b: Dec): Dec {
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

function decPlainString(d: Dec): string {
  if (d.digits.length === 0) return "0";
  const [intS, fracS] = decIntFrac(d);
  let out = d.neg ? "-" : "";
  out += intS;
  if (fracS.length > 0) out += `.${fracS}`;
  return out;
}

// ---- the number options and formatter ---------------------------------------

type Style = "decimal" | "percent" | "currency";
type SignDisplay = "auto" | "always" | "exceptZero" | "negative" | "never";
type UseGrouping = "auto" | "always" | "never" | "min2";
type TrailingZero = "auto" | "stripIfInteger";
type RoundingPriority = "auto" | "morePrecision" | "lessPrecision";
type RoundMode = "ceil" | "floor" | "expand" | "trunc" | "halfCeil" | "halfFloor" | "halfExpand" | "halfTrunc" | "halfEven";
type CurrencySign = "standard" | "accounting";
type CurrencyDisplay = "symbol" | "narrowSymbol" | "name" | "code" | "never";
type SelectMode = "plural" | "ordinal" | "exact";

interface NumOpts {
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

function cloneNumOpts(o: NumOpts): NumOpts {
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
}

function asRecord(value: unknown): Record<string, unknown> | null {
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

function cmpHalf(dropped: number[]): number {
  let idx = -1;
  for (let i = 0; i < dropped.length; i += 1) {
    if (dropped[i] !== 0) {
      idx = i;
      break;
    }
  }
  if (idx === -1) return -1;
  const d = dropped[idx];
  if (idx === 0) {
    if (d > 5) return 1;
    if (d < 5) return -1;
    for (let i = 1; i < dropped.length; i += 1) {
      if (dropped[i] !== 0) return 1;
    }
    return 0;
  }
  return -1;
}

function halfDecision(cmp: number, mode: RoundMode, negative: boolean, lastKept: number | undefined): boolean {
  if (cmp < 0) return false;
  if (cmp > 0) return true;
  switch (mode) {
    case "halfExpand":
      return true;
    case "halfTrunc":
      return false;
    case "halfEven":
      return lastKept !== undefined && lastKept % 2 === 1;
    case "halfCeil":
      return !negative;
    case "halfFloor":
      return negative;
    default:
      return true;
  }
}

function canRoundUp(
  cmp: number,
  droppedZero: boolean,
  mode: RoundMode,
  negative: boolean,
  lastKept: number | undefined,
): boolean {
  switch (mode) {
    case "trunc":
      return false;
    case "expand":
      return !droppedZero;
    case "ceil":
      return !droppedZero && !negative;
    case "floor":
      return !droppedZero && negative;
    default:
      return halfDecision(cmp, mode, negative, lastKept);
  }
}

function roundFraction(
  mag: Dec,
  maxFracRaw: number,
  minFracRaw: number,
  mode: RoundMode,
  negative: boolean,
  increment: number | undefined,
): [string, string] {
  const maxFrac = Math.max(0, Math.min(100, maxFracRaw));
  const minFrac = Math.max(0, Math.min(maxFrac, minFracRaw));
  if (decIsZero(mag)) return ["0", "0".repeat(minFrac)];
  const t = mag.exp + maxFrac;
  let intDigits: number[];
  let dropped: number[];
  if (t >= 0) {
    intDigits = mag.digits.concat(new Array<number>(t).fill(0));
    dropped = [];
  } else {
    const drop = -t;
    if (drop >= mag.digits.length) {
      intDigits = [];
      dropped = mag.digits.slice();
    } else {
      const split = mag.digits.length - drop;
      intDigits = mag.digits.slice(0, split);
      dropped = mag.digits.slice(split);
    }
  }
  const droppedZero = dropped.every((d) => d === 0);
  const inc = increment ?? 1;
  let nDigits: number[];
  if (inc <= 1) {
    const cmp = cmpHalf(dropped);
    const up = canRoundUp(cmp, droppedZero, mode, negative, intDigits[intDigits.length - 1]);
    nDigits = up ? incDigits(intDigits) : intDigits;
  } else {
    const xInt = Number(digitsToString(intDigits) || "0");
    if (Number.isSafeInteger(xInt)) {
      const q = Math.floor(xInt / inc);
      const r = xInt % inc;
      const twoR = 2 * r;
      let cmp: number;
      if (twoR >= inc) cmp = twoR === inc && droppedZero ? 0 : 1;
      else if (twoR + 2 <= inc) cmp = -1;
      else cmp = cmpHalf(dropped);
      const up = canRoundUp(cmp, droppedZero, mode, negative, intDigits[intDigits.length - 1]);
      const n = up ? (q + 1) * inc : q * inc;
      nDigits = n === 0 ? [] : String(n).split("").map((c) => c.charCodeAt(0) - 48);
    } else {
      const cmp = cmpHalf(dropped);
      const up = canRoundUp(cmp, droppedZero, mode, negative, intDigits[intDigits.length - 1]);
      nDigits = up ? incDigits(intDigits) : intDigits;
    }
  }
  let intStr: string;
  let fracStr: string;
  if (maxFrac === 0) {
    intStr = digitsToString(trimLeading(nDigits)) || "0";
    fracStr = "";
  } else if (nDigits.length <= maxFrac) {
    intStr = "0";
    fracStr = "0".repeat(maxFrac - nDigits.length) + digitsToString(nDigits);
  } else {
    const split = nDigits.length - maxFrac;
    intStr = digitsToString(trimLeading(nDigits.slice(0, split))) || "0";
    fracStr = digitsToString(nDigits.slice(split));
  }
  while (fracStr.length > minFrac && fracStr.endsWith("0")) fracStr = fracStr.slice(0, -1);
  return [intStr, fracStr];
}

function roundSignificant(mag: Dec, maxSigRaw: number, minSigRaw: number, mode: RoundMode, negative: boolean): [string, string] {
  if (decIsZero(mag)) return ["0", ""];
  const maxSig = Math.max(1, maxSigRaw);
  const minSig = Math.max(1, minSigRaw);
  const len = mag.digits.length;
  let kept: number[];
  let exp: number;
  if (len <= maxSig) {
    kept = mag.digits.slice();
    exp = mag.exp;
  } else {
    const dropped = mag.digits.slice(maxSig);
    const cmp = cmpHalf(dropped);
    const droppedZero = dropped.every((d) => d === 0);
    const last = mag.digits[maxSig - 1];
    const up = canRoundUp(cmp, droppedZero, mode, negative, last);
    kept = up ? incDigits(mag.digits.slice(0, maxSig)) : mag.digits.slice(0, maxSig);
    exp = mag.exp + (len - maxSig);
  }
  while (kept.length > 0 && kept[kept.length - 1] === 0) {
    kept.pop();
    exp += 1;
  }
  if (kept.length < minSig) {
    const pad = minSig - kept.length;
    kept = kept.concat(new Array<number>(pad).fill(0));
    exp -= pad;
  }
  const ds = digitsToString(kept);
  const pp = kept.length + exp;
  if (pp <= 0) return ["0", "0".repeat(-pp) + ds];
  if (pp >= ds.length) return [ds + "0".repeat(pp - ds.length), ""];
  return [ds.slice(0, pp), ds.slice(pp)];
}

function precisionOf(d: [string, string]): number {
  return (d[0] + d[1]).replace(/^0+/, "").replace(/0+$/, "").length;
}

function digitsFor(mag: Dec, options: NumOpts, style: Style, negative: boolean): [string, string] {
  const mode: RoundMode = options.roundingMode ?? "halfExpand";
  const priority: RoundingPriority = options.roundingPriority ?? "auto";
  const defaultMin = 0;
  const defaultMax = style === "percent" ? 0 : 3;
  const fractionDigits = (): [string, string] => {
    const lo = options.minimumFractionDigits ?? defaultMin;
    const hi = Math.max(lo, options.maximumFractionDigits ?? defaultMax);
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

function plainDigits(value: Dec, options: NumOpts, _locale: string): [string, string] {
  // `value` is the display value (for :percent already multiplied by 100).
  const style: Style = options.style ?? "decimal";
  const mag = decAbs(value);
  const [intStr, fracStr] = digitsFor(mag, options, style, decIsNegative(value));
  return [intStr === "" ? "0" : intStr, fracStr];
}

function roundValue(value: Dec, options: NumOpts, locale: string): Dec {
  const [intStr, fracStr] = plainDigits(value, options, locale);
  const text = fracStr === "" ? intStr : `${intStr}.${fracStr}`;
  const parsed = decParse(text) ?? decZero();
  return decIsNegative(value) ? decNegated(parsed) : parsed;
}

function currencyDigits(code: string): number {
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
    pieces.push(["integer", chunk]);
  });
  if (fracStr.length > 0) {
    pieces.push(["decimal", data.decimal]);
    pieces.push(["fraction", fracStr]);
  }
}

function buildPieces(value: Dec, options: NumOpts, locale: string): Piece[] {
  const data = localeData(locale);
  const style: Style = options.style ?? "decimal";
  const v = style === "percent" ? decMulPow10(value, 2) : value;
  const negative = decIsNegative(v);
  const mag = decAbs(v);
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

function formatNumber(value: Dec, options: NumOpts, locale: string): string {
  return buildPieces(value, options, locale)
    .map((p) => p[1])
    .join("");
}

function numberParts(value: Dec, options: NumOpts, locale: string): Mf2Part[] {
  return buildPieces(value, options, locale).map(([type, v]) => ({ type, value: v }));
}

// ---- the date formatter -----------------------------------------------------

type DateKind = "date" | "time" | "datetime";

interface DateOpts {
  dateFields?: string;
  dateLength?: string;
  timePrecision?: string;
  timeZoneStyle?: string;
  hour12?: boolean;
  timeZone?: string;
  calendar?: string;
}

interface Components {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

const DATE_FIELDS = ["weekday", "day-weekday", "month-day", "month-day-weekday", "year-month-day", "year-month-day-weekday"];
const DATE_LENGTHS = ["long", "medium", "short"];
const TIME_PRECISIONS = ["hour", "minute", "second"];

function dateSkeletonFor(fields: string, length: string): string {
  const table: Record<string, Record<string, string>> = {
    weekday: { long: "EEEE", medium: "E", short: "E" },
    "day-weekday": { long: "EEEEd", medium: "Ed", short: "Ed" },
    "month-day": { short: "Md", medium: "MMMd", long: "MMMMd" },
    "month-day-weekday": { short: "MEd", medium: "MMMEd", long: "MMMMd" },
    "year-month-day": { short: "yMd", medium: "yMMMd", long: "yMMMMd" },
    "year-month-day-weekday": { short: "yMEd", medium: "yMMMEd", long: "yMMMMEEEEd" },
  };
  return table[fields]?.[length] ?? "yMMMd";
}

function dateLengthOf(opts: DateOpts): string {
  const v = opts.dateLength;
  return v !== undefined && DATE_LENGTHS.includes(v) ? v : "medium";
}

function calendarSymbolsFor(locale: string): Record<string, unknown> {
  try {
    return calendarSymbols(locale) ?? calendarSymbols("en-US") ?? {};
  } catch {
    return {};
  }
}

function symAt(value: unknown, path: string[]): unknown {
  let cur: unknown = value;
  for (const key of path) {
    const rec = asRecord(cur);
    if (rec === null) return undefined;
    cur = rec[key];
  }
  return cur;
}

function symStr(symbols: Record<string, unknown>, path: string[], key: string): string | null {
  const v = symAt(symAt(symbols, path), [key]);
  return typeof v === "string" ? v : null;
}

function weekdayIndex(c: Components): number {
  // Zeller's congruence (0 = Sunday) for the proleptic gregorian date.
  let y = c.y;
  const m = c.mo;
  const d = c.d;
  if (m < 3) y -= 1;
  const k = ((y % 100) + 100) % 100;
  const j = Math.floor(y / 100);
  const mm = m < 3 ? m + 12 : m;
  const h = (d + Math.floor((13 * (mm + 1)) / 5) + k + Math.floor(k / 4) + Math.floor(j / 4) + 5 * j) % 7;
  return (((h % 7) + 7) % 7 + 6) % 7;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

function dateField(letter: string, count: number, c: Components, symbols: Record<string, unknown>): string {
  switch (letter) {
    case "y":
      return count === 2 ? pad(((c.y % 100) + 100) % 100, 2) : String(c.y);
    case "M":
      if (count <= 2) return pad(c.mo, count);
      return (
        symStr(symbols, ["months", "format", count >= 4 ? "wide" : "abbreviated"], String(c.mo)) ??
        symStr(symbols, ["months", "format", "wide"], String(c.mo)) ??
        String(c.mo)
      );
    case "d":
      return count >= 2 ? pad(c.d, 2) : String(c.d);
    case "E":
    case "e":
    case "c": {
      const key = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][weekdayIndex(c)];
      return symStr(symbols, ["days", "format", count >= 4 ? "wide" : "abbreviated"], key) ?? "";
    }
    case "H":
      return pad(c.h, count);
    case "h": {
      let hour = c.h % 12;
      if (hour === 0) hour = 12;
      return pad(hour, count);
    }
    case "m":
      return pad(c.mi, count);
    case "s":
      return pad(c.s, count);
    case "a": {
      const key = c.h < 12 ? "am" : "pm";
      return (
        symStr(symbols, ["dayPeriods", "format", "wide"], key) ??
        symStr(symbols, ["dayPeriods", "format", "abbreviated"], key) ??
        ""
      );
    }
    case "G": {
      const key = c.y < 0 ? "0" : "1";
      return symStr(symbols, ["eras", count >= 4 ? "wide" : "abbreviated"], key) ?? "";
    }
    case "Q":
    case "q": {
      const quarter = Math.floor((c.mo - 1) / 3) + 1;
      if (count <= 2) return String(quarter);
      return symStr(symbols, ["quarters", "abbreviated"], String(quarter)) ?? "";
    }
    default:
      return "";
  }
}

function renderDatePattern(pattern: string, c: Components, symbols: Record<string, unknown>): string {
  let out = "";
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "'") {
      if (pattern[i + 1] === "'") {
        out += "'";
        i += 2;
      } else {
        let j = i + 1;
        while (j < pattern.length && pattern[j] !== "'") {
          out += pattern[j];
          j += 1;
        }
        i = j + 1;
      }
    } else if (/[A-Za-z]/.test(ch)) {
      let j = i;
      while (j < pattern.length && pattern[j] === ch) j += 1;
      out += dateField(ch, j - i, c, symbols);
      i = j;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function datePatternFor(locale: string, fields: string, length: string, kind: "date" | "datetime"): string {
  try {
    const skel = dateSkeleton(locale, dateSkeletonFor(fields, length));
    if (skel !== null) return skel;
  } catch {
    /* fall through */
  }
  try {
    const p = datePattern(locale, kind, length);
    if (p !== null) return p;
  } catch {
    /* fall through */
  }
  return "yMMMd";
}

function formatTime(components: Components, opts: DateOpts, locale: string, symbols: Record<string, unknown>): string {
  const precision = opts.timePrecision !== undefined && TIME_PRECISIONS.includes(opts.timePrecision) ? opts.timePrecision : "minute";
  const hour12 = opts.hour12;
  let skeleton: string;
  if (precision === "hour") skeleton = hour12 === false ? "H" : "h";
  else if (precision === "second") skeleton = hour12 === false ? "Hms" : "hms";
  else skeleton = hour12 === false ? "Hm" : "hm";
  let pattern: string | null = null;
  try {
    pattern = dateSkeleton(locale, skeleton);
  } catch {
    pattern = null;
  }
  if (pattern === null) {
    try {
      pattern = datePattern(locale, "time", "medium");
    } catch {
      pattern = null;
    }
  }
  return renderDatePattern(pattern ?? "h:mm a", components, symbols);
}

function formatDate(components: Components, kind: DateKind, opts: DateOpts, locale: string): string {
  const symbols = calendarSymbolsFor(locale);
  const length = dateLengthOf(opts);
  const fields =
    opts.dateFields !== undefined && DATE_FIELDS.includes(opts.dateFields) ? opts.dateFields : "year-month-day";
  if (kind === "time") return formatTime(components, opts, locale, symbols);
  if (kind === "datetime") {
    let separator = "{1}, {0}";
    try {
      separator = datePattern(locale, "datetime", length) ?? separator;
    } catch {
      /* keep default */
    }
    const date = renderDatePattern(datePatternFor(locale, fields, length, "date"), components, symbols);
    const time = formatTime(components, opts, locale, symbols);
    return separator.replaceAll("{1}", date).replaceAll("{0}", time);
  }
  return renderDatePattern(datePatternFor(locale, fields, length, "date"), components, symbols);
}

function parseIsoDate(text: string): Components | null {
  const m = /^(?!0000)(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|1[0-3]):[0-5]\d|14:00)?)?$/.exec(
    text,
  );
  if (m === null) return null;
  return {
    y: parseInt(m[1], 10),
    mo: parseInt(m[2], 10),
    d: parseInt(m[3], 10),
    h: m[4] !== undefined ? parseInt(m[4], 10) : 0,
    mi: m[5] !== undefined ? parseInt(m[5], 10) : 0,
    s: m[6] !== undefined ? parseInt(m[6], 10) : 0,
  };
}

// ---- resolved values --------------------------------------------------------

type Dir = "ltr" | "rtl" | "unknown";
type DirOption = "ltr" | "rtl" | "auto" | "inherit";

interface NumVal {
  value: Dec;
  options: NumOpts;
  selectMode: SelectMode | null;
  selectExplicit: boolean;
  locale: string;
}

interface DateVal {
  components: Components;
  kind: DateKind;
  options: DateOpts;
  locale: string;
}

type RKind =
  | { k: "fallback"; source: string }
  | { k: "string"; value: string; locale?: string }
  | { k: "number"; num: NumVal }
  | { k: "date"; date: DateVal }
  | { k: "unknown"; value: string }
  | { k: "host"; host: Mf2HostValue };

interface RVal {
  kind: RKind;
  dirOption?: DirOption;
  id?: string;
}

function rvFallback(source: string): RVal {
  return { kind: { k: "fallback", source } };
}

function rvString(value: string, locale?: string): RVal {
  return { kind: { k: "string", value, locale } };
}

function rvNumber(value: Dec, options: NumOpts, selectMode: SelectMode | null, selectExplicit: boolean, locale: string): RVal {
  return { kind: { k: "number", num: { value, options, selectMode, selectExplicit, locale } } };
}

function rvUnknown(value: string): RVal {
  return { kind: { k: "unknown", value } };
}

function isFallback(v: RVal): boolean {
  return v.kind.k === "fallback";
}

function unwrapText(v: RVal): string | null {
  switch (v.kind.k) {
    case "fallback":
      return null;
    case "string":
      return v.kind.value;
    case "number":
      return decPlainString(v.kind.num.value);
    case "date":
      return formatDate(v.kind.date.components, v.kind.date.kind, v.kind.date.options, v.kind.date.locale);
    case "unknown":
      return v.kind.value;
    case "host": {
      const u = v.kind.host.unwrap?.();
      return u === undefined ? null : String(u);
    }
  }
}

function effectiveDirection(v: RVal): Dir {
  switch (v.dirOption) {
    case "ltr":
      return "ltr";
    case "rtl":
      return "rtl";
    case "auto":
      return "unknown";
    default:
      break;
  }
  if (v.kind.k === "host") {
    const d = v.kind.host.direction?.();
    return d === "ltr" ? "ltr" : d === "rtl" ? "rtl" : "unknown";
  }
  return v.kind.k === "number" ? "ltr" : "unknown";
}

function isIsolating(v: RVal): boolean {
  return v.dirOption !== undefined && v.dirOption !== "inherit";
}

function isSelectable(v: RVal): boolean {
  if (v.kind.k === "string") return true;
  if (v.kind.k === "number") return v.kind.num.selectMode !== null;
  if (v.kind.k === "host") return v.kind.host.selectable?.() === true;
  return false;
}

function valueText(v: RVal, locale: string): string {
  switch (v.kind.k) {
    case "fallback":
      return `{${v.kind.source}}`;
    case "string":
      return v.kind.value;
    case "number": {
      const n = v.kind.num;
      return formatNumber(n.value, n.options, n.locale === "" ? locale : n.locale);
    }
    case "date": {
      const d = v.kind.date;
      return formatDate(d.components, d.kind, d.options, d.locale === "" ? locale : d.locale);
    }
    case "unknown":
      return v.kind.value;
    case "host":
      return v.kind.host.format(locale);
  }
}

function valueParts(v: RVal, locale: string): Mf2Part[] {
  switch (v.kind.k) {
    case "fallback":
      return [{ type: "fallback", source: v.kind.source }];
    case "string": {
      const part: Mf2Part = { type: "string", value: v.kind.value, locale: v.kind.locale ?? locale };
      if (v.dirOption !== undefined && v.dirOption !== "inherit") part["dir"] = v.dirOption;
      if (v.id !== undefined) part["id"] = v.id;
      return [part];
    }
    case "number": {
      const n = v.kind.num;
      const loc = n.locale === "" ? locale : n.locale;
      return [{ type: "number", locale: loc, parts: numberParts(n.value, n.options, loc) }];
    }
    case "date": {
      const d = v.kind.date;
      const loc = d.locale === "" ? locale : d.locale;
      return [{ type: "datetime", value: formatDate(d.components, d.kind, d.options, loc), locale: loc }];
    }
    case "unknown":
      return [{ type: "unknown" }];
    case "host":
      return v.kind.host.parts
        ? v.kind.host.parts(locale)
        : [{ type: v.kind.host.type ?? "string", value: v.kind.host.format(locale) }];
  }
}

interface ROpt {
  value: string | Dec | boolean;
  literal: boolean;
}

type OptTyped = { t: "text"; v: string } | { t: "num"; v: Dec } | { t: "bool"; v: boolean };

function optText(opt: OptTyped): string {
  if (opt.t === "text") return opt.v;
  if (opt.t === "num") return decPlainString(opt.v);
  return opt.v ? "true" : "false";
}

function optDigitSize(opt: OptTyped): number | null {
  if (opt.t === "text") {
    return /^(?:0|[1-9][0-9]?)$/.test(opt.v) ? parseInt(opt.v, 10) : null;
  }
  if (opt.t === "num") {
    if (!decIsInteger(opt.v) || decIsNegative(opt.v)) return null;
    const n = decToInt(opt.v);
    return n !== null && n >= 0 && n <= 99 ? n : null;
  }
  return null;
}

function optInteger(opt: OptTyped): number | null {
  if (opt.t === "num") {
    if (!decIsInteger(opt.v) || decIsNegative(opt.v)) return null;
    return decToInt(opt.v);
  }
  if (opt.t === "text" && /^[0-9]+$/.test(opt.v)) return parseInt(opt.v, 10);
  return null;
}

function toTypedROpt(opt: ROpt): OptTyped {
  if (typeof opt.value === "string") return { t: "text", v: opt.value };
  if (typeof opt.value === "boolean") return { t: "bool", v: opt.value };
  return { t: "num", v: opt.value };
}

// ---- the evaluator ----------------------------------------------------------

class Evaluator {
  readonly errors: Mf2Issue[] = [];
  private readonly memo = new Map<string, RVal>();
  private readonly declarations = new Map<string, number>();
  private readonly params = new Map<string, unknown>();
  private readonly msgdir: Dir;

  constructor(
    private readonly message: Message,
    readonly locale: string,
    params: Record<string, unknown>,
    private readonly isolation: "default" | "none",
    private readonly hostFunctions: Record<string, RhoellaFunction | Mf2HostHandler> | undefined,
  ) {
    for (const [key, value] of Object.entries(params)) this.params.set(canonicalKey(key), value);
    message.declarations.forEach((declaration, index) => this.declarations.set(canonicalKey(declaration.name), index));
    this.msgdir = this.isolation === "default" ? messageDirection(locale) : "ltr";
  }

  emit(type: string, message: string): void {
    this.errors.push({ type, message });
  }

  // ---- selection

  selectPattern(): Element[] {
    if (this.message.body.kind === "pattern") return this.message.body.pattern;
    const { selectors, variants } = this.message.body;
    const resolved: Array<RVal | null> = [];
    for (const selector of selectors) {
      const value = this.resolveVariable(selector);
      if (isSelectable(value)) resolved.push(value);
      else {
        this.emit("bad-selector", `selector $${selector} cannot be used for selection`);
        resolved.push(null);
      }
    }
    let best: Variant | null = null;
    for (const variant of variants) {
      if (!this.selectorsMatch(resolved, variant.keys)) continue;
      if (best === null || this.selectorsCompare(resolved, variant.keys, best.keys)) best = variant;
    }
    return best === null ? [] : best.pattern;
  }

  private selectorsMatch(selectors: Array<RVal | null>, keys: Key[]): boolean {
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (key.kind !== "literal") continue;
      const sel = selectors[i] ?? null;
      if (sel === null) return false;
      if (!this.valueMatch(sel, canonicalKey(key.value))) return false;
    }
    return true;
  }

  private selectorsCompare(selectors: Array<RVal | null>, keys1: Key[], keys2: Key[]): boolean {
    for (let i = 0; i < keys1.length; i += 1) {
      const key1 = keys1[i];
      const key2 = keys2[i];
      const star1 = key1.kind === "catchall";
      const star2 = key2.kind === "catchall";
      if (star1 && !star2) return false;
      if (!star1 && star2) return true;
      if (star1) continue;
      if (key1.kind !== "literal" || key2.kind !== "literal") continue;
      const k1 = canonicalKey(key1.value);
      const k2 = canonicalKey(key2.value);
      if (k1 === k2) continue;
      const sel = selectors[i] ?? null;
      if (sel === null) return false;
      return this.valueBetterThan(sel, k1, k2);
    }
    return false;
  }

  private valueMatch(value: RVal, key: string): boolean {
    if (value.kind.k === "host") return value.kind.host.matches?.(key) === true;
    if (value.kind.k === "string") return key === canonicalKey(value.kind.value);
    if (value.kind.k !== "number") return false;
    const n = value.kind.num;
    if (decParse(key) !== null) return key === numExactSerialization(n);
    if (["zero", "one", "two", "few", "many", "other"].includes(key)) return numKeyword(n, this.locale) === key;
    this.emit("bad-variant-key", `key ${JSON.stringify(key)} is not a valid key for a number selector`);
    return false;
  }

  private valueBetterThan(value: RVal, k1: string, k2: string): boolean {
    if (value.kind.k === "host") return value.kind.host.betterThan?.(k1, k2) === true;
    if (value.kind.k !== "number") return false;
    return decParse(k1) !== null && decParse(k2) === null;
  }

  // ---- resolution

  resolveExpression(expr: Expr): RVal {
    if (expr.fn !== null) {
      let operand: RVal | null = null;
      if (expr.operand !== null) {
        operand =
          expr.operand.kind === "variable"
            ? this.resolveVariable(expr.operand.value)
            : rvString(expr.operand.value);
      }
      return this.resolveFunction(expr, expr.fn, operand);
    }
    if (expr.operand === null) return rvFallback("�");
    if (expr.operand.kind === "variable") return this.resolveVariable(expr.operand.value);
    return rvString(expr.operand.value);
  }

  resolveVariable(name: string): RVal {
    const key = canonicalKey(name);
    const memoized = this.memo.get(key);
    if (memoized !== undefined) return resourcedFallback(memoized, name);
    let value: RVal;
    const index = this.declarations.get(key);
    if (index !== undefined) {
      value = this.resolveDeclaration(index);
    } else if (this.params.has(key)) {
      value = this.externalValue(this.params.get(key));
    } else {
      this.emit("unresolved-variable", `variable $${name} is not available`);
      value = rvFallback(`$${name}`);
    }
    this.memo.set(key, value);
    return resourcedFallback(value, name);
  }

  private externalValue(raw: unknown): RVal {
    if (typeof raw === "string") return rvString(raw);
    if (typeof raw === "number") {
      const options: NumOpts = { style: "decimal" };
      return rvNumber(decFromNumber(raw), options, "plural", false, this.locale);
    }
    if (typeof raw === "boolean") return rvUnknown(raw ? "true" : "false");
    return rvUnknown(String(raw));
  }

  private resolveDeclaration(index: number): RVal {
    const declaration = this.message.declarations[index];
    if (declaration.kind === "input") {
      const key = canonicalKey(declaration.name);
      const operand = this.params.has(key)
        ? this.externalValue(this.params.get(key))
        : (() => {
            this.emit("unresolved-variable", `variable $${declaration.name} is not available`);
            return rvFallback(`$${declaration.name}`);
          })();
      if (declaration.expr.fn !== null) return this.resolveFunction(declaration.expr, declaration.expr.fn, operand);
      return operand;
    }
    return this.resolveExpression(declaration.expr);
  }

  private findFunction(name: string): { host?: RhoellaFunction | Mf2HostHandler; builtin?: string } | null {
    if (this.hostFunctions !== undefined && Object.prototype.hasOwnProperty.call(this.hostFunctions, name)) {
      return { host: this.hostFunctions[name] };
    }
    if (
      ["string", "number", "integer", "percent", "offset", "currency", "date", "time", "datetime", "spellout", "ordinal"].includes(
        name,
      )
    ) {
      return { builtin: name };
    }
    return null;
  }

  private resolveFunction(expr: Expr, fn: FnRef, operand: RVal | null): RVal {
    const source = fallbackSource(expr);
    const handler = this.findFunction(fn.name);
    const operandFallback = operand !== null && isFallback(operand);
    if (operandFallback && !(handler !== null && handler.builtin === "string")) {
      if (handler === null) this.emit("unknown-function", `unknown function :${fn.name}`);
      else this.emit("bad-operand", `the operand of :${fn.name} is unresolved`);
      return rvFallback(source);
    }
    if (handler === null) {
      this.emit("unknown-function", `unknown function :${fn.name}`);
      return rvFallback(source);
    }
    const options = this.resolveOptions(fn.options);
    const { dirOption, id } = this.extractUOptions(options, false);
    let result: RVal;
    if (handler.host !== undefined) {
      result = isHostHandler(handler.host)
        ? this.callHostHandler(handler.host, operand, options, source)
        : this.callHost(handler.host, operand, options, source);
    } else {
      result = this.callBuiltin(handler.builtin as string, operand, options, source);
    }
    if (dirOption !== undefined) result.dirOption = dirOption;
    if (id !== undefined) result.id = id;
    return result;
  }

  private resolveOptions(optionList: Opt[]): Map<string, ROpt> {
    const result = new Map<string, ROpt>();
    for (const option of optionList) {
      if (option.value.kind === "literal") {
        result.set(option.name, { value: option.value.value, literal: true });
      } else {
        const value = this.resolveVariable(option.value.value);
        if (isFallback(value)) {
          this.emit("bad-option", `the ${option.name} option is unresolved`);
          continue;
        }
        let optValue: string | Dec | boolean;
        if (value.kind.k === "number") optValue = value.kind.num.value;
        else if (value.kind.k === "string") optValue = value.kind.value;
        else if (value.kind.k === "unknown") optValue = value.kind.value === "true";
        else if (value.kind.k === "host") {
          const u = value.kind.host.unwrap?.();
          optValue =
            typeof u === "number" ? (decParse(String(u)) ?? String(u)) : typeof u === "boolean" ? u : (u ?? "");
        } else optValue = unwrapText(value) ?? "";
        result.set(option.name, { value: optValue, literal: false });
      }
    }
    return result;
  }

  private extractUOptions(options: Map<string, ROpt>, markup: boolean): { dirOption?: DirOption; id?: string } {
    let dirOption: DirOption | undefined;
    let id: string | undefined;
    for (const name of [...options.keys()]) {
      if (!name.startsWith("u:")) continue;
      const ropt = options.get(name) as ROpt;
      options.delete(name);
      if (name === "u:dir") {
        if (markup) {
          this.emit("bad-option", "u:dir is not allowed on markup");
          continue;
        }
        const text = optText(toTypedROpt(ropt));
        if (text === "ltr" || text === "rtl" || text === "auto" || text === "inherit") dirOption = text;
        else this.emit("bad-option", `invalid u:dir value ${JSON.stringify(text)}`);
      } else if (name === "u:id") {
        if (typeof ropt.value === "string") id = ropt.value;
        else this.emit("bad-option", `invalid u:id value ${JSON.stringify(optText(toTypedROpt(ropt)))}`);
      }
    }
    return { dirOption, id };
  }

  // ---- formatting

  format(): string {
    const pattern = this.selectPattern();
    let out = "";
    for (const element of pattern) {
      if (element.kind === "text") {
        out += element.value;
        continue;
      }
      const ph = element.placeholder;
      if (ph.kind === "markup") {
        this.markupPart(ph.markup);
        continue;
      }
      const value = this.resolveExpression(ph.expr);
      let text: string;
      try {
        text = valueText(value, this.locale);
      } catch (err) {
        const fe = err as { mf2FormatError?: string; message?: string };
        if (fe.mf2FormatError === undefined) throw err;
        this.emit(fe.mf2FormatError, fe.message ?? "");
        text = `{${fallbackSource(ph.expr)}}`;
      }
      const iso = this.isolationFor(value);
      out += iso === null ? text : `${iso[0]}${text}${iso[1]}`;
    }
    return out;
  }

  formatParts(): Mf2Part[] {
    const pattern = this.selectPattern();
    const out: Mf2Part[] = [];
    for (const element of pattern) {
      if (element.kind === "text") {
        out.push({ type: "text", value: element.value });
        continue;
      }
      const ph = element.placeholder;
      if (ph.kind === "markup") {
        out.push(this.markupPart(ph.markup));
        continue;
      }
      let value = this.resolveExpression(ph.expr);
      let parts: Mf2Part[];
      try {
        valueText(value, this.locale);
        parts = valueParts(value, this.locale);
      } catch (err) {
        const fe = err as { mf2FormatError?: string; message?: string };
        if (fe.mf2FormatError === undefined) throw err;
        this.emit(fe.mf2FormatError, fe.message ?? "");
        value = rvFallback(fallbackSource(ph.expr));
        parts = valueParts(value, this.locale);
      }
      const iso = this.isolationFor(value);
      if (iso === null) {
        out.push(...parts);
      } else {
        out.push({ type: "bidiIsolation", value: iso[0] });
        out.push(...parts);
        out.push({ type: "bidiIsolation", value: iso[1] });
      }
    }
    return out;
  }

  private isolationFor(value: RVal): [string, string] | null {
    if (this.isolation === "none") return null;
    const dir = effectiveDirection(value);
    if (dir === "ltr" && this.msgdir === "ltr" && !isIsolating(value)) return null;
    const open = dir === "ltr" ? "\u2066" : dir === "rtl" ? "\u2067" : "\u2068";
    return [open, "\u2069"];
  }

  private markupPart(markup: Markup): Mf2Part {
    const options: Record<string, string> = {};
    let id: string | undefined;
    for (const option of markup.options) {
      let ropt: ROpt;
      if (option.value.kind === "literal") {
        ropt = { value: option.value.value, literal: true };
      } else {
        const value = this.resolveVariable(option.value.value);
        if (isFallback(value)) {
          this.emit("bad-option", `the ${option.name} option is unresolved`);
          continue;
        }
        let optValue: string | Dec | boolean;
        if (value.kind.k === "number") optValue = value.kind.num.value;
        else if (value.kind.k === "string") optValue = value.kind.value;
        else if (value.kind.k === "unknown") optValue = value.kind.value === "true";
        else if (value.kind.k === "host") {
          const u = value.kind.host.unwrap?.();
          optValue =
            typeof u === "number" ? (decParse(String(u)) ?? String(u)) : typeof u === "boolean" ? u : (u ?? "");
        } else optValue = unwrapText(value) ?? "";
        ropt = { value: optValue, literal: false };
      }
      if (option.name === "u:id") {
        if (typeof ropt.value === "string") id = ropt.value;
        else this.emit("bad-option", `invalid u:id value ${JSON.stringify(optText(toTypedROpt(ropt)))}`);
      } else if (option.name === "u:dir") {
        this.emit("bad-option", "u:dir is not allowed on markup");
      } else if (!option.name.startsWith("u:")) {
        options[option.name] = optText(toTypedROpt(ropt));
      }
    }
    const part: Mf2Part = { type: "markup", kind: markup.kind, name: markup.name };
    if (id !== undefined) part["id"] = id;
    if (Object.keys(options).length > 0) part["options"] = options;
    return part;
  }

  // ---- the builtin functions

  private callHostHandler(handler: Mf2HostHandler, operand: RVal | null, options: Map<string, ROpt>, source: string): RVal {
    let hostOperand: Mf2HostOperand | null = null;
    if (operand !== null) {
      switch (operand.kind.k) {
        case "host":
          hostOperand = { kind: "host", value: operand.kind.host };
          break;
        case "number":
          hostOperand = { kind: "number", value: Number(decPlainString(operand.kind.num.value)) };
          break;
        case "string":
          hostOperand = { kind: "string", value: operand.kind.value };
          break;
        case "unknown":
          hostOperand = { kind: "unknown", value: operand.kind.value };
          break;
        case "fallback":
          hostOperand = { kind: "fallback", source: operand.kind.source };
          break;
        case "date":
          hostOperand = { kind: "unknown", value: "" };
          break;
      }
    }
    const hostOptions: Record<string, Mf2HostOption> = {};
    for (const [name, ropt] of options) {
      const typed = toTypedROpt(ropt);
      hostOptions[name] = {
        value: typed.t === "text" ? typed.v : typed.t === "num" ? Number(decPlainString(typed.v)) : typed.v,
        literal: ropt.literal,
      };
    }
    const ctx: Mf2HostContext = {
      locale: this.locale,
      emit: (type: string, message: string) => this.emit(type, message),
    };
    const value = handler.resolve(hostOperand, hostOptions, ctx);
    if (value === null || value === undefined) return rvFallback(source);
    return { kind: { k: "host", host: value } };
  }

  private callHost(fn: RhoellaFunction, operand: RVal | null, options: Map<string, ROpt>, _source: string): RVal {
    const named: Record<string, string> = {};
    for (const [name, ropt] of options) named[name] = optText(toTypedROpt(ropt));
    named["locale"] = this.locale;
    const positional = operand === null ? [] : [unwrapText(operand) ?? ""];
    try {
      return rvString(fn(positional, named), this.locale);
    } catch (err) {
      if (err instanceof FluentError) {
        this.emit("bad-operand", err.message);
        return rvFallback(_source);
      }
      throw err;
    }
  }

  private callBuiltin(name: string, operand: RVal | null, options: Map<string, ROpt>, source: string): RVal {
    switch (name) {
      case "string":
        return this.builtinString(operand, source);
      case "number":
        return this.builtinNumber(operand, options, source, "number" as const);
      case "integer":
        return this.builtinNumber(operand, options, source, "integer" as const);
      case "percent":
        return this.builtinNumber(operand, options, source, "percent" as const);
      case "offset":
        return this.builtinOffset(operand, options, source);
      case "currency":
        return this.builtinCurrency(operand, options, source);
      case "date":
        return this.builtinDate(operand, options, source, "date" as const);
      case "time":
        return this.builtinDate(operand, options, source, "time" as const);
      case "datetime":
        return this.builtinDate(operand, options, source, "datetime" as const);
      case "spellout":
        return this.builtinSpellout(operand, source, false);
      case "ordinal":
        return this.builtinSpellout(operand, source, true);
      default:
        return rvFallback(source);
    }
  }

  private numericOperand(operand: RVal | null): Dec | null {
    if (operand === null) {
      this.emit("bad-operand", "a numeric operand is required");
      return null;
    }
    if (operand.kind.k === "number") return operand.kind.num.value;
    if (operand.kind.k === "string") {
      const d = decParse(operand.kind.value);
      if (d !== null) return d;
      this.emit("bad-operand", `${JSON.stringify(operand.kind.value)} is not a numeric value`);
      return null;
    }
    if (operand.kind.k === "unknown") {
      const d = decParse(operand.kind.value);
      if (d !== null) return d;
      this.emit("bad-operand", `${JSON.stringify(operand.kind.value)} is not a numeric value`);
      return null;
    }
    this.emit("bad-operand", "a numeric operand is required");
    return null;
  }

  private builtinString(operand: RVal | null, source: string): RVal {
    if (operand === null) {
      this.emit("bad-operand", ":string requires an operand");
      return rvFallback(source);
    }
    if (operand.kind.k === "fallback") return rvString("", this.locale);
    if (operand.kind.k === "number") return rvString(decPlainString(operand.kind.num.value), this.locale);
    if (operand.kind.k === "date") {
      const d = operand.kind.date;
      return rvString(formatDate(d.components, d.kind, d.options, this.locale), this.locale);
    }
    return rvString(unwrapText(operand) ?? "", this.locale);
  }

  private normalizeNumberOptions(options: Map<string, ROpt>): NumOpts {
    const out: NumOpts = {};
    for (const [name, ropt] of options) {
      const text = optText(toTypedROpt(ropt));
      switch (name) {
        case "signDisplay":
          if (["auto", "always", "exceptZero", "negative", "never"].includes(text)) out.signDisplay = text as SignDisplay;
          else this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the signDisplay option`);
          break;
        case "useGrouping":
          if (text === "true") out.useGrouping = "always";
          else if (text === "false") out.useGrouping = "never";
          else if (["auto", "always", "never", "min2"].includes(text)) out.useGrouping = text as UseGrouping;
          else this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the useGrouping option`);
          break;
        case "trailingZeroDisplay":
          if (text === "auto" || text === "stripIfInteger") out.trailingZeroDisplay = text;
          else this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the trailingZeroDisplay option`);
          break;
        case "roundingPriority":
          if (text === "auto" || text === "morePrecision" || text === "lessPrecision") out.roundingPriority = text;
          else this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the roundingPriority option`);
          break;
        case "roundingMode":
          if (["ceil", "floor", "expand", "trunc", "halfCeil", "halfFloor", "halfExpand", "halfTrunc", "halfEven"].includes(text))
            out.roundingMode = text as RoundMode;
          else this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the roundingMode option`);
          break;
        case "currencySign":
          if (text === "standard" || text === "accounting") out.currencySign = text;
          else this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the currencySign option`);
          break;
        case "currencyDisplay":
          if (["symbol", "narrowSymbol", "name", "code", "never"].includes(text)) out.currencyDisplay = text as CurrencyDisplay;
          else this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the currencyDisplay option`);
          break;
        case "minimumIntegerDigits":
        case "minimumFractionDigits":
        case "maximumFractionDigits":
        case "minimumSignificantDigits":
        case "maximumSignificantDigits": {
          const n = optDigitSize(toTypedROpt(ropt));
          if (n === null) this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the ${name} option`);
          else if (name === "minimumIntegerDigits") out.minimumIntegerDigits = n;
          else if (name === "minimumFractionDigits") out.minimumFractionDigits = n;
          else if (name === "maximumFractionDigits") out.maximumFractionDigits = n;
          else if (name === "minimumSignificantDigits") out.minimumSignificantDigits = n;
          else out.maximumSignificantDigits = n;
          break;
        }
        case "roundingIncrement": {
          const n = optInteger(toTypedROpt(ropt));
          if (n !== null && [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000].includes(n))
            out.roundingIncrement = n;
          else this.emit("bad-option", `invalid value ${JSON.stringify(text)} for the roundingIncrement option`);
          break;
        }
        default:
          break;
      }
    }
    return out;
  }

  private operandNumberOptions(operand: RVal | null, kind: "number" | "integer" | "percent" | "offset" | "currency"): NumOpts {
    if (operand === null || operand.kind.k !== "number") return {};
    const opts = cloneNumOpts(operand.kind.num.options);
    delete opts.style;
    if (kind === "integer") {
      delete opts.minimumFractionDigits;
      delete opts.maximumFractionDigits;
      delete opts.minimumSignificantDigits;
    } else if (kind === "percent") {
      delete opts.minimumIntegerDigits;
      delete opts.roundingIncrement;
    }
    return opts;
  }

  private builtinNumber(
    operand: RVal | null,
    options: Map<string, ROpt>,
    source: string,
    kind: "number" | "integer" | "percent",
  ): RVal {
    const num = this.numericOperand(operand);
    if (num === null) return rvFallback(source);
    const operandNum = operand !== null && operand.kind.k === "number" ? operand.kind.num : null;
    let selectable = true;
    let selectMode: SelectMode = "plural";
    let selectExplicit = false;
    if (kind !== "percent") {
      const selectOpt = options.get("select");
      if (selectOpt !== undefined) {
        if (!selectOpt.literal) {
          this.emit("bad-option", "the select option must be set by a literal");
          selectable = false;
        } else {
          const text = optText(toTypedROpt(selectOpt));
          if (text === "plural" || text === "ordinal" || text === "exact") selectMode = text;
          else {
            this.emit("bad-option", `invalid select option ${JSON.stringify(text)}`);
            selectable = false;
          }
          selectExplicit = true;
        }
      }
    }
    if (operandNum !== null && operandNum.selectExplicit) {
      this.emit("bad-option", "the select option cannot come from the operand");
      selectable = false;
    }
    const merged: NumOpts = { ...this.operandNumberOptions(operand, kind), ...this.normalizeNumberOptions(options) };
    if (kind === "percent") merged.style = "percent";
    let value = num;
    if (kind === "integer") {
      merged.style = "decimal";
      merged.maximumFractionDigits = 0;
      merged.minimumFractionDigits = 0;
      value = roundValue(num, merged, this.locale);
    }
    return rvNumber(value, merged, selectable ? selectMode : null, selectExplicit && selectable, this.locale);
  }

  private builtinOffset(operand: RVal | null, options: Map<string, ROpt>, source: string): RVal {
    const num = this.numericOperand(operand);
    if (num === null) return rvFallback(source);
    const add = options.get("add");
    const sub = options.get("subtract");
    if (add === undefined && sub === undefined) {
      this.emit("bad-option", ":offset requires exactly one of add or subtract");
      return rvFallback(source);
    }
    if (add !== undefined && sub !== undefined) {
      this.emit("bad-option", ":offset accepts only one of add or subtract");
      return rvFallback(source);
    }
    const choice = (add ?? sub) as ROpt;
    const n = optDigitSize(toTypedROpt(choice));
    if (n === null) {
      this.emit("bad-option", `invalid offset ${JSON.stringify(optText(toTypedROpt(choice)))}`);
      return rvFallback(source);
    }
    const delta = decParse(String(n)) ?? decZero();
    const value = add !== undefined ? decAdd(num, delta) : decAdd(num, decNegated(delta));
    return rvNumber(value, this.operandNumberOptions(operand, "offset"), "plural", false, this.locale);
  }

  private builtinCurrency(operand: RVal | null, options: Map<string, ROpt>, source: string): RVal {
    let currency: string | null = null;
    const curOpt = options.get("currency");
    if (curOpt !== undefined) {
      const raw = optText(toTypedROpt(curOpt));
      if (/^[A-Za-z]{3}$/.test(raw)) currency = raw.toUpperCase();
      else {
        this.emit("bad-option", `invalid currency ${JSON.stringify(raw)}`);
        return rvFallback(source);
      }
    }
    const operandNum = operand !== null && operand.kind.k === "number" ? operand.kind.num : null;
    const operandCurrency =
      operandNum !== null && operandNum.options.style === "currency" ? (operandNum.options.currency ?? null) : null;
    let num: Dec;
    if (operandNum !== null && operandCurrency !== null) {
      if (currency !== null) {
        this.emit("bad-option", "the currency option cannot override the operand's currency");
        return rvFallback(source);
      }
      currency = operandCurrency;
      num = operandNum.value;
    } else {
      const n = this.numericOperand(operand);
      if (n === null) return rvFallback(source);
      num = n;
      if (currency === null) {
        this.emit("bad-operand", "a numeric operand needs the currency option");
        return rvFallback(source);
      }
    }
    const merged: NumOpts = { ...this.operandNumberOptions(operand, "currency"), ...this.normalizeNumberOptions(options) };
    let digits = currencyDigits(currency);
    const fd = options.get("fractionDigits");
    if (fd !== undefined) {
      const text = optText(toTypedROpt(fd));
      if (text !== "auto") {
        const n = optDigitSize(toTypedROpt(fd));
        if (n !== null) digits = n;
        else this.emit("bad-option", `invalid fractionDigits ${JSON.stringify(text)}`);
      }
    }
    merged.minimumFractionDigits = digits;
    merged.maximumFractionDigits = digits;
    merged.style = "currency";
    merged.currency = currency;
    return rvNumber(num, merged, null, false, this.locale);
  }

  private builtinDate(operand: RVal | null, options: Map<string, ROpt>, source: string, kind: DateKind): RVal {
    let components: Components | null = null;
    let inherited: DateOpts | undefined;
    if (operand !== null && operand.kind.k === "date") {
      components = operand.kind.date.components;
      inherited = { ...operand.kind.date.options };
    } else if (operand !== null && operand.kind.k === "string") {
      components = parseIsoDate(operand.kind.value);
      if (components === null) this.emit("bad-operand", `${JSON.stringify(operand.kind.value)} is not a date/time literal`);
    } else if (operand === null) {
      this.emit("bad-operand", "a date/time operand is required");
    } else {
      this.emit("bad-operand", "a date/time operand is required");
    }
    if (components === null) return rvFallback(source);
    const opts: DateOpts = inherited ?? {};
    this.dateOptionsInto(kind, options, opts);
    return { kind: { k: "date", date: { components, kind, options: opts, locale: this.locale } } };
  }

  private dateOptionsInto(kind: DateKind, options: Map<string, ROpt>, opts: DateOpts): void {
    const allowed =
      kind === "date"
        ? ["fields", "length", "timeZone", "calendar"]
        : kind === "time"
          ? ["precision", "timeZoneStyle", "hour12", "timeZone", "calendar"]
          : ["dateFields", "dateLength", "timePrecision", "timeZoneStyle", "hour12", "timeZone", "calendar"];
    for (const [name, ropt] of options) {
      if (!allowed.includes(name)) continue;
      if (name === "timeZone") opts.timeZone = optText(toTypedROpt(ropt));
      else if (name === "calendar") opts.calendar = optText(toTypedROpt(ropt));
      else if (name === "hour12") {
        const typed = toTypedROpt(ropt);
        if (typed.t === "bool") opts.hour12 = typed.v;
        else if (typed.t === "text" && (typed.v === "true" || typed.v === "false")) opts.hour12 = typed.v === "true";
        else this.emit("bad-option", `invalid hour12 ${JSON.stringify(optText(typed))}`);
      } else if (!ropt.literal) {
        this.emit("bad-option", `the ${name} option must be set by a literal`);
      } else {
        const text = optText(toTypedROpt(ropt));
        const valid =
          (name === "fields" || name === "dateFields")
            ? DATE_FIELDS.includes(text)
            : (name === "length" || name === "dateLength")
              ? DATE_LENGTHS.includes(text)
              : (name === "precision" || name === "timePrecision")
                ? TIME_PRECISIONS.includes(text)
                : name === "timeZoneStyle"
                  ? text === "long" || text === "short"
                  : false;
        if (!valid) {
          this.emit("bad-option", `invalid ${name} option ${JSON.stringify(text)}`);
          continue;
        }
        if (name === "fields" || name === "dateFields") opts.dateFields = text;
        else if (name === "length" || name === "dateLength") opts.dateLength = text;
        else if (name === "precision" || name === "timePrecision") opts.timePrecision = text;
        else if (name === "timeZoneStyle") opts.timeZoneStyle = text;
      }
    }
  }

  private builtinSpellout(operand: RVal | null, source: string, isOrdinal: boolean): RVal {
    const num = this.numericOperand(operand);
    if (num === null) return rvFallback(source);
    const integer = decIsInteger(num) ? decToInt(num) : null;
    if (integer === null) {
      this.emit("bad-operand", `:${isOrdinal ? "ordinal" : "spellout"} expects an integer operand`);
      return rvFallback(source);
    }
    try {
      const text = isOrdinal
        ? ordinal(integer, { locale: this.locale, ruleset: "spellout-ordinal" })
        : spellout(integer, { locale: this.locale, ruleset: "spellout-cardinal" });
      return rvString(text, this.locale);
    } catch (err) {
      this.emit("bad-operand", (err as Error).message);
      return rvFallback(source);
    }
  }
}

function resourcedFallback(value: RVal, name: string): RVal {
  if (isFallback(value)) return rvFallback(`$${name}`);
  return value;
}

function messageDirection(locale: string): Dir {
  const tryLayout = (loc: string): Dir | null => {
    try {
      const layout = asRecord(localeLayout(loc));
      if (layout === null) return null;
      return layout["character_order"] === "right-to-left" ? "rtl" : "ltr";
    } catch {
      return null;
    }
  };
  const direct = tryLayout(locale);
  if (direct !== null) return direct;
  try {
    const max = maximizeLocale(locale);
    if (max !== null) {
      const r = tryLayout(max);
      if (r !== null) return r;
    }
  } catch {
    /* ignore */
  }
  return "ltr";
}

// ---- number selection helpers -------------------------------------------------

function numExactSerialization(n: NumVal): string {
  const display = n.options.style === "percent" ? decMulPow10(n.value, 2) : n.value;
  const plainInt =
    decIsInteger(display) &&
    n.options.minimumFractionDigits === undefined &&
    n.options.minimumIntegerDigits === undefined &&
    n.options.minimumSignificantDigits === undefined &&
    n.options.maximumSignificantDigits === undefined;
  if (plainInt) return String(decToInt(display) ?? decPlainString(display));
  const loc = n.locale === "" ? "en-US" : n.locale;
  const [intStr, fracStr] = plainDigits(n.value, n.options, loc);
  const text = fracStr === "" ? intStr : `${intStr}.${fracStr}`;
  if (decIsNegative(display) && !text.startsWith("-")) return `-${text}`;
  return text;
}

function numKeyword(n: NumVal, locale: string): string | null {
  const mode = n.selectMode;
  if (mode === null || mode === "exact") return null;
  const pluralType = mode === "ordinal" ? "ordinal" : "cardinal";
  const loc = n.locale === "" ? locale : n.locale;
  const display = n.options.style === "percent" ? decMulPow10(n.value, 2) : n.value;
  const [intStr, fracStr] = plainDigits(display, n.options, loc);
  const operand = fracStr === "" ? intStr : `${intStr}.${fracStr}`;
  try {
    return pluralCategory(operand, loc, pluralType);
  } catch {
    return null;
  }
}

// ---- the public entry points ------------------------------------------------

function makeEvaluator(source: string, params: Record<string, unknown>, locale: string, options: Mf2Options): Evaluator {
  const message = new Parser(source).parse();
  const loc = locale === "" ? "en-US" : locale;
  return new Evaluator(message, loc, params ?? {}, options.bidiIsolation ?? "default", options.functions);
}

/**
 * Format an MF2 message with the Default Bidi Strategy: the formatted
 * string. `options.errors` collects the recoverable errors emitted.
 * Raises Mf2SyntaxError (a malformed message) or Mf2DataModelError (an
 * invalid message; its `type` is the specification's error name).
 */
export function mf2Format(
  source: string,
  params: Record<string, unknown> = {},
  locale = "en-US",
  options: Mf2Options = {},
): string {
  const evaluator = makeEvaluator(source, params, locale, options);
  const out = evaluator.format();
  if (options.errors !== undefined) options.errors.push(...evaluator.errors);
  return out;
}

/** Format an MF2 message to its structured parts. */
export function mf2FormatParts(
  source: string,
  params: Record<string, unknown> = {},
  locale = "en-US",
  options: Mf2Options = {},
): Mf2Part[] {
  const evaluator = makeEvaluator(source, params, locale, options);
  const parts = evaluator.formatParts();
  if (options.errors !== undefined) options.errors.push(...evaluator.errors);
  return parts;
}
