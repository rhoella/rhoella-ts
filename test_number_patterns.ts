/**
 * The number-patterns parity (rhoella/rhoella#436): the host surface's
 * numberPatterns must match the Ruby reference exactly across the oracle
 * cases (107 rows) — every baked locale's record (scientific pattern,
 * rational patterns, misc patterns), the subtag ladder and the
 * unknown-locale null.
 *
 *   node --experimental-strip-types --import tsx test_number_patterns.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { numberPatterns } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const oracle = JSON.parse(readFileSync("fixtures/number-patterns-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{ kind: string; locale: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  assert.deepStrictEqual(numberPatterns(c.locale), c.want, `${c.kind} ${c.locale}`);
  checked += 1;
}
assert.strictEqual(checked, 107);

// The spelled-out laws.
const en = numberPatterns("en") as Record<string, unknown>;
assert.strictEqual(en["locale"], "en");
assert.strictEqual(en["scientific_pattern"], "#E0");
assert.strictEqual(en["rational_pattern"], "{0}\u2044{1}");
assert.strictEqual(en["rational_integer_pattern"], "{0}\u202f{1}");
assert.strictEqual(en["rational_integer_pattern_alt"], "{0}\u2060{1}");
assert.strictEqual(en["rational_usage"], "sometimes");
assert.deepStrictEqual(en["misc_patterns"], {
  approximately: "~{0}",
  atLeast: "{0}+",
  atMost: "\u2264{0}",
  range: "{0}\u2013{1}",
});
assert.strictEqual((numberPatterns("hi") as Record<string, unknown>)["scientific_pattern"], "[#E0]");
assert.strictEqual(
  ((numberPatterns("ar") as Record<string, unknown>)["misc_patterns"] as Record<string, string>)["atLeast"],
  "+{0}",
);
assert.strictEqual(
  (numberPatterns("ar") as Record<string, unknown>)["rational_integer_pattern_alt"],
  "{1}\u202f{0}\u2060",
);
assert.deepStrictEqual(numberPatterns("fr-FR"), numberPatterns("fr"));
assert.strictEqual(numberPatterns("xx"), null);

console.log("test_number_patterns: ok");
