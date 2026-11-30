/**
 * The engine's error taxonomy (the Ruby reference: Rhoella::Error and
 * its subclasses). A separate module so the CLDR modules can subclass
 * the base without an import cycle through index.ts.
 */

export class FluentError extends Error {}
export class ParseError extends FluentError {}
export class ResolutionError extends FluentError {}
/** Raised by a registered function when its arguments are invalid
 * (wrong arity, non-numeric input). The formatter renders the
 * function-name fallback `FN()` (no braces — upstream's argument-error
 * shape, distinct from the `{FN()}` unknown-function fallback); any
 * other exception propagates, because it is a bug in the callable. */
export class FunctionError extends FluentError {}
