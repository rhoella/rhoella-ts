/**
 * MessageFormat 2 — the v1 core subset (rhoella/rhoella#269).
 *
 * MF2 sits BESIDE the Fluent engine: separate entry points, no change
 * to the Fluent path. The v1 subset covers the issue's scope — a
 * pattern grammar with `.input` / `.local` declarations, placeholders
 * and a function registry:
 *
 *   * simple messages: a pattern of text, escapes (`\\ \{ \| \}`) and
 *     placeholders;
 *   * expressions: `{ $var }`, `{ |quoted literal| }`, `{ 42 }`,
 *     `{ $var :function opt=value }` and the `ns:name` function form;
 *   * complex messages: `.input {$var}` / `.input {$var :fn}` /
 *     `.local $x = {expr}` declarations and the `{{ pattern }}` body;
 *   * a function registry mapped to the engine's functions:
 *     `:number` -> NUMBER (locale-aware), `:string` -> identity,
 *     `:spellout` -> SPELLOUT, `:ordinal` -> ORDINAL;
 *   * fallbacks: an unresolved variable renders the placeholder's
 *     canonical form `{$name}`; an unknown function or a function's
 *     argument error renders the placeholder source unchanged.
 *
 * Out of scope for v1 (see the rhoella gem's docs/messageformat2.md):
 * `.match` selection and plural arms, the `:currency` / `:date` /
 * `:time` functions, and bidi isolation.
 */
import { FluentError } from "./errors.js";
import { NUMBER, ORDINAL, SPELLOUT, type RhoellaFunction } from "./index.js";

export class Mf2SyntaxError extends FluentError {}

type OptionValue =
  | { kind: "literal"; value: string }
  | { kind: "variable"; value: string };

interface Mf2Expr {
  kind: "variable" | "literal";
  value: string;
  fn: string | null;
  options: Array<[string, OptionValue]>;
  source: string;
}

type Declaration =
  | { kind: "input"; expr: Mf2Expr }
  | { kind: "local"; name: string; expr: Mf2Expr };

type Element = { kind: "text"; value: string } | { kind: "expr"; expr: Mf2Expr };

interface Message {
  declarations: Declaration[];
  pattern: Element[];
}

const IDENT = /[A-Za-z_][A-Za-z0-9_-]*/y;
const NUMBER_LITERAL = /-?\d+(?:\.\d+)?/y;

class Parser {
  private pos = 0;

  constructor(private readonly s: string) {}

  parse(): Message {
    const declarations: Declaration[] = [];
    const save = this.pos;
    this.skipWs();
    while (this.declarationAhead()) {
      declarations.push(this.parseDeclaration());
      this.skipWs();
    }
    let pattern: Element[];
    if (declarations.length > 0) {
      if (!this.s.startsWith("{{", this.pos)) {
        throw new Mf2SyntaxError(`mf2: expected {{...}} after declarations at ${this.pos}`);
      }
      this.pos += 2;
      pattern = this.parsePattern(true);
    } else if (this.s.startsWith("{{", this.pos)) {
      this.pos += 2;
      pattern = this.parsePattern(true);
    } else {
      // A simple message: its leading whitespace is pattern content.
      this.pos = save;
      pattern = this.parsePattern(false);
    }
    this.skipWs();
    if (this.pos < this.s.length) {
      throw new Mf2SyntaxError(`mf2: unexpected trailing input at ${this.pos}`);
    }
    return { declarations, pattern };
  }

  private skipWs(): void {
    while (this.pos < this.s.length && " \t\n\r".includes(this.s[this.pos])) this.pos += 1;
  }

  private declarationAhead(): boolean {
    return this.s.startsWith(".input", this.pos) || this.s.startsWith(".local", this.pos);
  }

  private matchAt(regex: RegExp): string | null {
    regex.lastIndex = this.pos;
    const match = regex.exec(this.s);
    if (!match || match.index !== this.pos) return null;
    this.pos = regex.lastIndex;
    return match[0];
  }

  private parseIdent(): string {
    const ident = this.matchAt(IDENT);
    if (ident === null) throw new Mf2SyntaxError(`mf2: expected an identifier at ${this.pos}`);
    return ident;
  }

  private parseName(): string {
    const first = this.parseIdent();
    if (this.s[this.pos] === ":") {
      this.pos += 1;
      return `${first}:${this.parseIdent()}`;
    }
    return first;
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
        if (next !== "\\" && next !== "{" && next !== "|" && next !== "}") {
          throw new Mf2SyntaxError(`mf2: invalid escape at ${this.pos}`);
        }
        out += next;
        this.pos += 2;
      } else {
        out += c;
        this.pos += 1;
      }
    }
    throw new Mf2SyntaxError("mf2: unterminated quoted literal");
  }

  private parseOperand(): { kind: "variable" | "literal"; value: string } {
    const c = this.s[this.pos];
    if (c === "$") {
      this.pos += 1;
      return { kind: "variable", value: this.parseIdent() };
    }
    if (c === "|") return { kind: "literal", value: this.parseQuotedLiteral() };
    const number = this.matchAt(NUMBER_LITERAL);
    if (number === null) throw new Mf2SyntaxError(`mf2: expected an operand at ${this.pos}`);
    return { kind: "literal", value: number };
  }

  private parseOptionValue(): OptionValue {
    const c = this.s[this.pos];
    if (c === "|") return { kind: "literal", value: this.parseQuotedLiteral() };
    if (c === "$") {
      this.pos += 1;
      return { kind: "variable", value: this.parseIdent() };
    }
    const number = this.matchAt(NUMBER_LITERAL);
    if (number !== null) return { kind: "literal", value: number };
    const ident = this.matchAt(IDENT);
    if (ident === null) throw new Mf2SyntaxError(`mf2: expected an option value at ${this.pos}`);
    return { kind: "literal", value: ident };
  }

  private parseExpression(): Mf2Expr {
    const start = this.pos;
    this.pos += 1; // {
    this.skipWs();
    const operand = this.parseOperand();
    this.skipWs();
    let fn: string | null = null;
    const options: Array<[string, OptionValue]> = [];
    if (this.s[this.pos] === ":") {
      this.pos += 1;
      fn = this.parseName();
      for (;;) {
        this.skipWs();
        if (this.pos >= this.s.length || this.s[this.pos] === "}") break;
        const option = this.parseIdent();
        this.skipWs();
        if (this.s[this.pos] !== "=") {
          throw new Mf2SyntaxError(`mf2: expected = after option ${option}`);
        }
        this.pos += 1;
        this.skipWs();
        options.push([option, this.parseOptionValue()]);
      }
    }
    this.skipWs();
    if (this.s[this.pos] !== "}") {
      throw new Mf2SyntaxError(`mf2: unclosed expression at ${start}`);
    }
    this.pos += 1;
    return { ...operand, fn, options, source: this.s.slice(start, this.pos) };
  }

  private parseDeclaration(): Declaration {
    if (this.s.startsWith(".input", this.pos)) {
      this.pos += 6;
      this.skipWs();
      if (this.s[this.pos] !== "{") throw new Mf2SyntaxError("mf2: expected { after .input");
      const expr = this.parseExpression();
      if (expr.kind !== "variable") {
        throw new Mf2SyntaxError("mf2: .input requires a variable expression");
      }
      return { kind: "input", expr };
    }
    this.pos += 6;
    this.skipWs();
    if (this.s[this.pos] !== "$") {
      throw new Mf2SyntaxError("mf2: expected a $variable after .local");
    }
    this.pos += 1;
    const name = this.parseIdent();
    this.skipWs();
    if (this.s[this.pos] !== "=") {
      throw new Mf2SyntaxError("mf2: expected = after the local variable");
    }
    this.pos += 1;
    this.skipWs();
    if (this.s[this.pos] !== "{") throw new Mf2SyntaxError("mf2: expected { after =");
    return { kind: "local", name, expr: this.parseExpression() };
  }

  private parsePattern(quoted: boolean): Element[] {
    const elements: Element[] = [];
    let buffer = "";
    while (this.pos < this.s.length) {
      const c = this.s[this.pos];
      if (c === "\\") {
        const next = this.s[this.pos + 1];
        if (next !== "\\" && next !== "{" && next !== "|" && next !== "}") {
          throw new Mf2SyntaxError(`mf2: invalid escape at ${this.pos}`);
        }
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
        elements.push({ kind: "expr", expr: this.parseExpression() });
      } else if (c === "}") {
        throw new Mf2SyntaxError(`mf2: unexpected } at ${this.pos}`);
      } else {
        buffer += c;
        this.pos += 1;
      }
    }
    if (quoted) throw new Mf2SyntaxError("mf2: unclosed {{...}} pattern");
    if (buffer.length > 0) elements.push({ kind: "text", value: buffer });
    return elements;
  }
}

// Built lazily: the mf2 module is re-exported from index.ts, so the
// default-registry functions are only bound at call time.
function defaultRegistry(): Record<string, RhoellaFunction> {
  return {
    string: (positional) => positional[0] ?? "",
    number: NUMBER,
    spellout: SPELLOUT,
    ordinal: ORDINAL,
  };
}

function applyFunction(
  expr: Mf2Expr,
  value: string,
  env: Map<string, string | null>,
  locale: string,
  registry: Record<string, RhoellaFunction>,
): string {
  if (expr.fn === null) return value;
  const fn = registry[expr.fn];
  if (fn === undefined) return expr.source;
  const named: Record<string, string> = {};
  for (const [name, option] of expr.options) {
    named[name] =
      option.kind === "variable" ? (env.get(option.value) ?? "") : option.value;
  }
  named["locale"] = locale;
  try {
    return fn([value], named);
  } catch (err) {
    if (err instanceof FluentError) return expr.source;
    throw err;
  }
}

function evaluate(
  expr: Mf2Expr,
  env: Map<string, string | null>,
  locale: string,
  registry: Record<string, RhoellaFunction>,
): string | null {
  let raw: string | null;
  if (expr.kind === "variable") {
    raw = env.get(expr.value) ?? null;
    if (raw === null) return null;
  } else {
    raw = expr.value;
  }
  return applyFunction(expr, raw, env, locale, registry);
}

/**
 * Format an MF2 message (the v1 core subset): `mf2Format(source, params,
 * locale?)`. Raises Mf2SyntaxError on a malformed message.
 */
export function mf2Format(
  source: string,
  params: Record<string, unknown> = {},
  locale = "en-US",
  registry?: Record<string, RhoellaFunction>,
): string {
  registry ??= defaultRegistry();
  const message = new Parser(source).parse();
  const env = new Map<string, string | null>();
  for (const [key, value] of Object.entries(params)) env.set(key, String(value));
  for (const declaration of message.declarations) {
    if (declaration.kind === "input") {
      const name = declaration.expr.value;
      const raw = env.get(name);
      if (raw !== undefined && raw !== null) {
        env.set(name, applyFunction(declaration.expr, raw, env, locale, registry));
      }
    } else {
      env.set(declaration.name, evaluate(declaration.expr, env, locale, registry));
    }
  }
  let out = "";
  for (const element of message.pattern) {
    if (element.kind === "text") {
      out += element.value;
    } else {
      const value = evaluate(element.expr, env, locale, registry);
      if (value !== null) {
        out += value;
      } else if (element.expr.kind === "variable") {
        out += `{$${element.expr.value}}`;
      } else {
        out += element.expr.source;
      }
    }
  }
  return out;
}
