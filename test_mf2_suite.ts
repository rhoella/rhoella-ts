/**
 * MessageFormat 2 — the official Unicode conformance suite in the
 * TypeScript engine (rhoella/rhoella#411): testsuite/mf2/*.json, the
 * vendored rhoella-testsuite v0.1.18 copy of unicode-org/message-format-wg
 * test/tests at f7de92a0593b (16 files, 462 cases). Every case runs with the
 * suite's own assertions — `exp`, `expParts` (a subset match) and
 * `expErrors` in order (none when the suite expects none) — through the
 * public API with the value-returning host-handler contract; the suite's
 * test-only functions (:test:function, :test:select, :test:format) are host
 * handlers here, never in the library (the Ruby runner
 * tools/mf2_conformance.rb is the reference this port follows).
 *
 *   node --experimental-strip-types --import tsx test_mf2_suite.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  mf2Format,
  mf2FormatParts,
  Mf2DataModelError,
  Mf2FormatError,
  Mf2SyntaxError,
  type Mf2HostContext,
  type Mf2HostHandler,
  type Mf2HostOperand,
  type Mf2HostOption,
  type Mf2HostValue,
  type Mf2Issue,
  type Mf2Part,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

const SUITE_DIR = path.join(ROOT, "testsuite", "mf2");
const SUITE_COMMIT = "f7de92a0593b2700e57bddc28233f17ea0876549";

// ---- the suite's test-only functions (test/README.md) ----------------------

/** The resolved value of :test:function / :test:select / :test:format: the
 * numeric Input plus DecimalPlaces / FailsFormat / FailsSelect. */
class TestValue implements Mf2HostValue {
  constructor(
    readonly input: number,
    readonly decimalPlaces: number,
    readonly failsFormat: boolean,
    readonly failsSelect: boolean,
    readonly formattable: boolean,
    readonly canSelect: boolean,
  ) {}

  // Used as an option value, the resolved value is the Input value.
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

/** The :test:* handler: resolves its operand and options into a TestValue. */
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
          : typeof places.value === "number"
            ? places.value === 0 || places.value === 1
              ? places.value
              : null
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

// ---- the assertions ---------------------------------------------------------

/** The suite's part comparison: a subset match on objects (an extra key or
 * option in the actual part is allowed) and an exact-length, element-wise
 * match on arrays. */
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

    const errors: Mf2Issue[] = [];
    let out: string | null = null;
    let parseError: string | null = null;
    try {
      out = mf2Format(test.src, params, locale, { bidiIsolation: isolation, errors, functions: TEST_FUNCTIONS });
    } catch (error) {
      if (error instanceof Mf2DataModelError) parseError = error.type;
      else if (error instanceof Mf2SyntaxError) parseError = "syntax-error";
      else throw error;
    }
    const emitted = parseError === null ? errors.map((error) => error.type) : [parseError];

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
      if (parseError === null) {
        try {
          const parts = mf2FormatParts(test.src, params, locale, {
            bidiIsolation: isolation,
            functions: TEST_FUNCTIONS,
          });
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
  `typescript mf2 suite: ${passed}/${total} (string ${stringPass}/${stringCases}, parts ${partsPass}/${partsCases}, errors ${errorPass}/${errorCases})`,
);
assert.equal(total, 462, "the suite carries 462 cases");
assert.equal(failures.length, 0, `${failures.length} suite cases failed`);
