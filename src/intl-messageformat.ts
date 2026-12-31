/**
 * The `Intl.MessageFormat`-shaped adapter over rhoella's MessageFormat 2
 * engine (rhoella/rhoella#463): a `MessageFormat` class with the shape of
 * the TC39 `Intl.MessageFormat` proposal and the `messageformat` 4.x
 * polyfill — `new MessageFormat(locales, source, options)` (locales
 * first, source second), `.format(values?, onError?)`,
 * `.formatToParts(values?, onError?)`, `.resolvedOptions()` — backed by
 * the full rhoella MF2 engine (the official Unicode conformance suite,
 * 462/462, through this entry point in test_intl_messageformat.ts).
 *
 *   import { MessageFormat } from "rhoella/intl-messageformat";
 *   const mf = new MessageFormat("en", "Hello {$name}!");
 *   mf.format({ name: "world" });          // "Hello world!"
 *   mf.formatToParts({ name: "world" });   // [{ type: "text", … }, …]
 *
 * Shape notes (documented divergences from the proposal):
 *   * `bidiIsolation` is "compatibility" (the default — rhoella's Default
 *     Bidi Strategy) or "none"; rhoella's own "default" is accepted as an
 *     alias of "compatibility".
 *   * A `source` that is a `MessageData` object is not supported — only
 *     the MF2 source string (the constructor raises a TypeError).
 *   * `dir` is accepted for API compatibility and reported by
 *     `resolvedOptions()`, but the engine derives the message direction
 *     from the first locale's script (the Default Bidi Strategy).
 *   * `functions` takes rhoella's MF2 host contract — a value-returning
 *     `Mf2HostHandler` (`resolve`) or a legacy `RhoellaFunction` — not
 *     the proposal's `MessageFunction` function shape; wrap a
 *     function-shaped handler in an `Mf2HostHandler`.
 *   * Only the first locale of a list is used (the CLDR lookup ladder
 *     resolves it to the data's locale).
 *   * Non-literal parts carry the rhoella MF2 part fields (`type`,
 *     `value`, `locale`, `options`, …); the proposal's `source` key is
 *     added for markup parts (`#name`, `#name /`, `/name`) and is not
 *     emitted on value parts.
 *   * Syntax and data-model errors throw from the constructor
 *     (`Mf2SyntaxError` / `Mf2DataModelError`, `.type` set, exactly as
 *     rhoella's parser reports them); recoverable errors go to `onError`
 *     as `MessageFormatError` (`type` + `message`), or a console warning
 *     when no handler is given (the proposal's "issue a warning").
 */
import {
  mf2Format,
  mf2FormatParts,
  mf2MessageDirection,
  validateMf2,
  type Mf2HostHandler,
  type Mf2Issue,
  type Mf2Options,
  type Mf2Part,
} from "./mf2.js";

/** A function value the adapter hands to rhoella's MF2 host contract:
 * a value-returning `Mf2HostHandler` or the legacy string-in/string-out
 * `RhoellaFunction`. */
export type MessageFormatFunction = NonNullable<Mf2Options["functions"]>[string];

export type MessagePart = Mf2Part;

export interface MessageFormatOptions {
  /** "compatibility" (the default — the Default Bidi Strategy) or "none";
   * rhoella's "default" is accepted as an alias. */
  bidiIsolation?: "compatibility" | "none" | "default";
  /** Reported by resolvedOptions(); the engine always derives the base
   * direction from the first locale's script. */
  dir?: "ltr" | "rtl" | "auto";
  /** Custom MF2 functions in rhoella's host-handler contract. */
  functions?: Record<string, MessageFormatFunction>;
  localeMatcher?: "best fit" | "lookup";
}

export interface ResolvedMessageFormatOptions {
  locales: string[];
  bidiIsolation: "compatibility" | "none";
  dir: "ltr" | "rtl" | "auto";
  functions: Record<string, MessageFormatFunction>;
  localeMatcher: "best fit" | "lookup";
}

/** A recoverable MF2 issue handed to `onError`: the specification's
 * error `type` and rhoella's `message`. */
export class MessageFormatError extends Error {
  constructor(
    readonly type: string,
    message = type,
  ) {
    super(message);
    this.name = "MessageFormatError";
  }
}

/** The `Intl.MessageFormat`-shaped formatter over rhoella's MF2 engine. */
export class MessageFormat {
  private readonly locale: string;
  private readonly source: string;
  private readonly isolation: "default" | "none";
  private readonly functions: Record<string, MessageFormatFunction> | undefined;
  private readonly resolved: ResolvedMessageFormatOptions;

  constructor(
    locales: string | string[] | undefined,
    source: string,
    options: MessageFormatOptions = {},
  ) {
    const list = (locales === undefined ? [] : Array.isArray(locales) ? locales : [locales]).map(String);
    this.locale = list.length > 0 && list[0] !== "" ? list[0] : "en-US";
    if (typeof source !== "string") {
      throw new TypeError(
        "MessageFormat: source must be an MF2 source string (MessageData sources are not supported)",
      );
    }
    validateMf2(source);
    this.source = source;
    const iso = options.bidiIsolation ?? "compatibility";
    this.isolation = iso === "none" ? "none" : "default";
    this.functions = options.functions;
    this.resolved = {
      locales: list.length > 0 ? list : [this.locale],
      bidiIsolation: this.isolation === "none" ? "none" : "compatibility",
      dir: options.dir ?? mf2MessageDirection(this.locale),
      functions: { ...(options.functions ?? {}) },
      localeMatcher: options.localeMatcher ?? "best fit",
    };
  }

  /** Format the message to a string. Recoverable errors go to `onError`
   * as `MessageFormatError`s (a console warning when no handler is
   * given); the affected expression keeps its fallback representation. */
  format(values: Record<string, unknown> = {}, onError?: (error: Error) => void): string {
    const errors: Mf2Issue[] = [];
    const out = mf2Format(this.source, values ?? {}, this.locale, {
      bidiIsolation: this.isolation,
      errors,
      functions: this.functions,
    });
    this.report(errors, onError);
    return out;
  }

  /** Format the message to its structured parts: `text` parts, the value
   * parts (`string`, `number`, `datetime`, …), `bidiIsolation` isolates
   * and `markup` parts (with the proposal's `source` field added). */
  formatToParts(values: Record<string, unknown> = {}, onError?: (error: Error) => void): MessagePart[] {
    const errors: Mf2Issue[] = [];
    const parts = mf2FormatParts(this.source, values ?? {}, this.locale, {
      bidiIsolation: this.isolation,
      errors,
      functions: this.functions,
    });
    this.report(errors, onError);
    return parts.map(adaptPart);
  }

  /** The options resolved at construction. */
  resolvedOptions(): ResolvedMessageFormatOptions {
    return {
      ...this.resolved,
      locales: [...this.resolved.locales],
      functions: { ...this.resolved.functions },
    };
  }

  private report(errors: Mf2Issue[], onError?: (error: Error) => void): void {
    for (const issue of errors) {
      const error = new MessageFormatError(issue.type, issue.message || issue.type);
      if (onError) onError(error);
      else console.warn(`MessageFormat: ${error.type}: ${error.message}`);
    }
  }
}

/** Add the proposal's `source` key to a markup part (`#name`, `#name /`,
 * `/name`); value parts pass through unchanged. */
function adaptPart(part: Mf2Part): Mf2Part {
  if (part["type"] === "markup") {
    const kind = part["kind"];
    const name = part["name"];
    if (typeof name === "string" && typeof kind === "string" && part["source"] === undefined) {
      const source = kind === "close" ? `/${name}` : kind === "standalone" ? `#${name} /` : `#${name}`;
      return { ...part, source };
    }
  }
  return part;
}
