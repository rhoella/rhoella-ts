/**
 * The Fluent default-function oracle (rhoella/rhoella#441): the
 * NUMBER option matrix and the DATETIME matrix generated from the Ruby
 * reference (testsuite/semantics/expected/fluent-functions.json,
 * rhoella-testsuite v0.1.21) replayed through the pure-TypeScript
 * engine — the rendered value, or the error class and message when
 * the function raises CldrError.
 *
 *   node --experimental-strip-types --import tsx test_fluent_functions.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { CldrError, FluentError, format, useCldrData } from "./src/index.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

// The pure lane: the sealed fixture feeds the pure readers as text (no
// native routing), so the oracle exercises the TypeScript engine only.
useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

interface OracleCase {
  pattern: string;
  vars: Record<string, unknown>;
  expected?: string;
  error?: string;
  error_message?: string;
}

const oracle = JSON.parse(
  readFileSync(path.join(ROOT, "testsuite", "semantics", "expected", "fluent-functions.json"), "utf-8"),
) as { number: Record<string, OracleCase>; datetime: Record<string, OracleCase> };

let total = 0;
for (const [kind, cases] of Object.entries(oracle)) {
  for (const [id, c] of Object.entries(cases)) {
    let got: Record<string, unknown>;
    try {
      got = { expected: format(c.pattern, c.vars) };
    } catch (err) {
      if (!(err instanceof FluentError)) throw err;
      got = { error: err.constructor.name, error_message: err.message };
    }
    const want: Record<string, unknown> =
      c.error !== undefined
        ? { error: c.error, error_message: c.error_message }
        : { expected: c.expected };
    assert.deepStrictEqual(got, want, `${kind}: ${id}`);
    total += 1;
  }
}

const numberCount = Object.keys(oracle.number).length;
const datetimeCount = Object.keys(oracle.datetime).length;
assert.ok(numberCount > 0 && datetimeCount > 0, "the oracle carries NUMBER and DATETIME cases");
assert.ok(CldrError.name === "CldrError");
console.log(
  `rhoella typescript fluent functions: ${total} cases green ` +
    `(${numberCount} NUMBER, ${datetimeCount} DATETIME)`,
);
