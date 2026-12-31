/**
 * The Intl.MessageFormat-shaped adapter (rhoella/rhoella#463): the API
 * shape — `new MessageFormat(locales, source, options)`, `.format()`,
 * `.formatToParts()`, `.resolvedOptions()` — and the official Unicode
 * MessageFormat 2 conformance suite run THROUGH the adapter entry point:
 * testsuite/mf2/*.json, 16 files, 462 cases at commit f7de92a0593b, the
 * same assertions as test_mf2_suite.ts (exp / expParts / expErrors in
 * order) with the suite's test-only functions supplied as rhoella host
 * handlers through the adapter's `functions` option.
 *
 *   node --experimental-strip-types --import tsx test_intl_messageformat.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  MessageFormat,
  MessageFormatError,
  type MessageFormatOptions,
} from "./src/intl-messageformat.js";
import {
  Mf2DataModelError,
  Mf2FormatError,
  Mf2SyntaxError,
  type Mf2HostContext,
  type Mf2HostHandler,
  type Mf2HostOperand,
  type Mf2HostOption,
  type Mf2HostValue,
  type Mf2Part,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

// ---- the API shape ---------------------------------------------------------

let checks = 0;

// Constructor order: locales first, source second (the proposal and the
// messageformat 4.x polyfill). Default bidiIsolation is "compatibility"
// (rhoella's Default Bidi Strategy: FSI … PDI around the expression).
const shape = new MessageFormat("en", "Hello {$name}!");
assert.equal(shape.format({ name: "world" }), "Hello \u2068world\u2069!");
assert.deepEqual(shape.formatToParts({ name: "world" }), [
  { type: "text", value: "Hello " },
  { type: "bidiIsolation", value: "\u2068" },
  { type: "string", value: "world", locale: "en" },
  { type: "bidiIsolation", value: "\u2069" },
  { type: "text", value: "!" },
]);
assert.deepEqual(shape.resolvedOptions(), {
  locales: ["en"],
  bidiIsolation: "compatibility",
  dir: "ltr",
  functions: {},
  localeMatcher: "best fit",
});
checks += 3;

// bidiIsolation: "none" — no isolates; "default" is rhoella's alias of
// "compatibility".
const plain = new MessageFormat("en", "Hello {$name}", { bidiIsolation: "none" });
assert.equal(plain.format({ name: "world" }), "Hello world");
assert.equal(plain.resolvedOptions().bidiIsolation, "none");
const alias = new MessageFormat("en", "Hello {$name}", { bidiIsolation: "default" });
assert.equal(alias.resolvedOptions().bidiIsolation, "compatibility");
checks += 3;

// locales: a list uses its first entry; undefined falls back to en-US;
// an RTL locale derives the message direction from its script.
const list = new MessageFormat(["fr-CA", "en"], "Bonjour {$name}");
assert.deepEqual(list.resolvedOptions().locales, ["fr-CA", "en"]);
const fallbackLocale = new MessageFormat(undefined, "Hi {$name}");
assert.deepEqual(fallbackLocale.resolvedOptions().locales, ["en-US"]);
const arabic = new MessageFormat("ar", "مرحبا {$name}");
assert.equal(arabic.resolvedOptions().dir, "rtl");
assert.equal(arabic.format({ name: "world" }), "مرحبا \u2068world\u2069");
checks += 4;

// The plural select reaches the CLDR plural rules for the locale.
const plural = new MessageFormat(
  "en",
  ".input {$n :number} .match $n\none {{{$n} item}}\n* {{{$n} items}}",
);
assert.equal(plural.format({ n: 1 }), "1 item");
assert.equal(plural.format({ n: 3 }), "3 items");
checks += 2;

// formatToParts: markup carries the proposal's `source` key
// (#open, #standalone /, /close); options resolve variables.
const markup = new MessageFormat(
  "en",
  "{#b}bold{/b} {#img src=|x| /} {#link href=$u}u{/link}",
).formatToParts({ u: "/x" });
assert.deepEqual(markup, [
  { type: "markup", kind: "open", name: "b", source: "#b" },
  { type: "text", value: "bold" },
  { type: "markup", kind: "close", name: "b", source: "/b" },
  { type: "text", value: " " },
  { type: "markup", kind: "standalone", name: "img", options: { src: "x" }, source: "#img /" },
  { type: "text", value: " " },
  { type: "markup", kind: "open", name: "link", options: { href: "/x" }, source: "#link" },
  { type: "text", value: "u" },
  { type: "markup", kind: "close", name: "link", source: "/link" },
]);
checks += 1;

// Syntax and data-model errors throw from the constructor.
assert.throws(() => new MessageFormat("en", "Hello {"), Mf2SyntaxError);
assert.throws(
  () => new MessageFormat("en", ".input {$x :number} .match $x\none {{a}}"),
  (error: unknown) => error instanceof Mf2DataModelError && error.type === "missing-fallback-variant",
);
// A non-string source (MessageData) is refused loudly.
assert.throws(() => new MessageFormat("en", { type: "message" } as unknown as string), TypeError);
checks += 3;

// Recoverable errors go to onError as MessageFormatError (type +
// message) with the expression's fallback rendered; no handler → a
// console warning instead of a throw.
const issues: MessageFormatError[] = [];
const badOperand = new MessageFormat("en", "Hello {$name :number}");
assert.equal(
  badOperand.format({ name: "x" }, (error) => issues.push(error as MessageFormatError)),
  "Hello \u2068{$name}\u2069",
);
assert.equal(issues.length, 1);
assert.ok(issues[0] instanceof MessageFormatError);
assert.equal(issues[0].type, "bad-operand");
assert.ok(issues[0].message.length > 0);
checks += 3;

// Custom functions: rhoella's host-handler contract through `functions`.
const upper: Mf2HostHandler = {
  resolve(operand: Mf2HostOperand | null): Mf2HostValue | null {
    if (operand === null || operand.kind !== "string") return null;
    return { format: () => operand.value.toUpperCase() };
  },
};
const custom = new MessageFormat("en", "Hi {$name :upper}", { functions: { upper } });
assert.equal(custom.format({ name: "abc" }), "Hi \u2068ABC\u2069");
assert.equal(Object.keys(custom.resolvedOptions().functions).length, 1);
checks += 2;

// ---- the official MF2 suite through the adapter ----------------------------

/** The resolved value of :test:function / :test:select / :test:format: the
 * numeric Input plus DecimalPlaces / FailsFormat / FailsSelect (the same
 * handler as test_mf2_suite.ts — the suite's test-only functions live in
 * the runner, never in the library). */
class TestValue implements Mf2HostValue {
  constructor(
    readonly input: number,
    readonly decimalPlaces: number,
    readonly failsFormat: boolean,
    readonly failsSelect: boolean,
    readonly formattable: boolean,
    readonly canSelect: boolean,
  ) {}

  unwrap(): number {
    return this.input;
  }

  format(): string {
    if (this.failsFormat) throw new Mf2FormatError("bad-option", "the test function fails to format");
    if (!this.formattable) throw new Mf2FormatError("not-formattable", ":test:select cannot be formatted");
    const sign = this.input < 0 ? "-" : "";
    const abs = Math.abs(this.input);
    const int = Math.floor(abs);
    let text = `${sign}${int}`;
    if (this.decimalPlaces === 1) text += `.${Math.floor((abs - int) * 10)}`;
    return text;
  }

  parts(): Mf2Part[] {
    return [{ type: "test", value: this.format() }];
  }

  selectable(): boolean {
    return this.canSelect && !this.failsSelect;
  }

  matches(key: string): boolean {
    return this.input === 1 && (key === "1" || (this.decimalPlaces === 1 && key === "1.0"));
  }

  betterThan(k1: string): boolean {
    return k1 === "1.0";
  }

  direction(): "ltr" {
    return "ltr";
  }
}

class TestFunction implements Mf2HostHandler {
  constructor(private readonly name: string) {}

  resolve(
    operand: Mf2HostOperand | null,
    options: Record<string, Mf2HostOption>,
    ctx: Mf2HostContext,
  ): Mf2HostValue | null {
    let input: number | null = null;
    let decimalPlaces = 0;
    let failsFormat = false;
    let failsSelect = false;
    if (operand !== null) {
      if (operand.kind === "host" && operand.value instanceof TestValue) {
        input = operand.value.input;
        decimalPlaces = operand.value.decimalPlaces;
        failsFormat = operand.value.failsFormat;
        failsSelect = operand.value.failsSelect;
      } else if (operand.kind === "number") {
        input = operand.value;
      } else if (operand.kind === "string") {
        input = operand.value.trim() === "" ? null : Number(operand.value);
        if (Number.isNaN(input)) input = null;
      } else if (operand.kind === "unknown") {
        input = Number(operand.value);
        if (Number.isNaN(input)) input = null;
      }
    }
    if (input === null) {
      ctx.emit("bad-operand", "the test function requires a numeric operand");
      return null;
    }

    const places = options["decimalPlaces"];
    if (places !== undefined) {
      const v =
        typeof places.value === "string"
          ? places.value === "0" || places.value === "1"
            ? Number(places.value)
            : null
          : places.value === 0 || places.value === 1
            ? places.value
            : null;
      if (v === null) {
        ctx.emit("bad-option", `invalid decimalPlaces ${JSON.stringify(places.value)}`);
        return null;
      }
      decimalPlaces = v;
    }

    const fails = options["fails"];
    if (fails !== undefined) {
      const text = String(fails.value);
      if (text === "always") {
        failsFormat = true;
        failsSelect = true;
      } else if (text === "format") failsFormat = true;
      else if (text === "select") failsSelect = true;
      else if (text !== "never") ctx.emit("bad-option", `invalid fails ${JSON.stringify(fails.value)}`);
    }

    return new TestValue(
      input,
      decimalPlaces,
      failsFormat,
      failsSelect,
      this.name !== "test:select",
      this.name !== "test:format",
    );
  }
}

const TEST_FUNCTIONS: Record<string, Mf2HostHandler> = {
  "test:function": new TestFunction("test:function"),
  "test:select": new TestFunction("test:select"),
  "test:format": new TestFunction("test:format"),
};

function subsetMatch(expected: unknown, actual: unknown): boolean {
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) && expected.length === actual.length && expected.every((e, i) => subsetMatch(e, actual[i]))
    );
  }
  if (expected !== null && typeof expected === "object") {
    if (actual === null || typeof actual !== "object") return false;
    return Object.entries(expected).every(([key, value]) => key in actual && subsetMatch(value, (actual as Record<string, unknown>)[key]));
  }
  return expected === actual;
}

interface SuiteTest {
  name?: string;
  src: string;
  params?: Array<{ name: string; value: unknown }>;
  locale?: string;
  bidiIsolation?: "default" | "none";
  exp?: string;
  expParts?: unknown;
  expErrors?: Array<{ type: string }>;
}

interface SuiteFile {
  scenario?: string;
  defaultTestProperties?: {
    locale?: string;
    bidiIsolation?: "default" | "none";
    expErrors?: Array<{ type: string }>;
  };
  tests: SuiteTest[];
}

const SUITE_DIR = path.join(ROOT, "testsuite", "mf2");
const SUITE_COMMIT = "f7de92a0593b2700e57bddc28233f17ea0876549";

const manifest = JSON.parse(readFileSync(path.join(SUITE_DIR, "manifest.json"), "utf8")) as {
  commit: string;
  files: Record<string, { sha256: string; bytes: number }>;
};
assert.equal(manifest.commit, SUITE_COMMIT, "the pinned suite commit");

let total = 0;
let passed = 0;
let stringCases = 0;
let stringPass = 0;
let partsCases = 0;
let partsPass = 0;
let errorCases = 0;
let errorPass = 0;
const failures: string[] = [];

for (const file of Object.keys(manifest.files).sort()) {
  const data = JSON.parse(readFileSync(path.join(SUITE_DIR, file), "utf8")) as SuiteFile;
  const defaults = data.defaultTestProperties ?? {};
  for (const test of data.tests) {
    total += 1;
    const params: Record<string, unknown> = {};
    for (const param of test.params ?? []) params[param.name] = param.value;
    const locale = test.locale ?? defaults.locale ?? "en-US";
    const isolation = test.bidiIsolation ?? defaults.bidiIsolation ?? "default";
    const expectedErrors = (test.expErrors ?? defaults.expErrors ?? []).map((error) => error.type);
    const options: MessageFormatOptions = {
      bidiIsolation: isolation === "none" ? "none" : "compatibility",
      functions: TEST_FUNCTIONS,
    };

    const errors: string[] = [];
    let mf: MessageFormat | null = null;
    let parseError: string | null = null;
    try {
      mf = new MessageFormat(locale, test.src, options);
    } catch (error) {
      if (error instanceof Mf2DataModelError) parseError = error.type;
      else if (error instanceof Mf2SyntaxError) parseError = "syntax-error";
      else throw error;
    }
    let out: string | null = null;
    if (mf !== null) {
      out = (mf as MessageFormat).format(params, (error) => {
        errors.push((error as MessageFormatError).type);
      });
    }
    const emitted = parseError === null ? errors : [parseError];

    let casePass = true;
    const label = `${file} ${test.name ?? "?"}`;

    errorCases += 1;
    if (JSON.stringify(emitted) === JSON.stringify(expectedErrors)) errorPass += 1;
    else {
      casePass = false;
      failures.push(`${label}: errors expected ${JSON.stringify(expectedErrors)}, got ${JSON.stringify(emitted)}`);
    }

    if (test.exp !== undefined) {
      stringCases += 1;
      if (out === test.exp) stringPass += 1;
      else {
        casePass = false;
        failures.push(`${label}: exp ${JSON.stringify(test.exp)}, got ${JSON.stringify(parseError === null ? out : `raise ${parseError}`)}`);
      }
    }

    if (test.expParts !== undefined) {
      partsCases += 1;
      let ok = false;
      if (parseError === null && mf !== null) {
        try {
          const parts = (mf as MessageFormat).formatToParts(params, () => {});
          ok = subsetMatch(test.expParts, parts);
        } catch {
          ok = false;
        }
      }
      if (ok) partsPass += 1;
      else {
        casePass = false;
        failures.push(`${label}: expParts differs`);
      }
    }

    if (casePass) passed += 1;
  }
}

for (const failure of failures.slice(0, 40)) console.error(`FAIL ${failure}`);
console.log(
  `typescript Intl.MessageFormat adapter: ${checks} shape checks green; official suite through the adapter ${passed}/${total} (string ${stringPass}/${stringCases}, parts ${partsPass}/${partsCases}, errors ${errorPass}/${errorCases})`,
);
assert.equal(total, 462, "the suite carries 462 cases");
assert.equal(failures.length, 0, `${failures.length} suite cases failed`);
