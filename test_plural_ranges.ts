/**
 * The plural-ranges parity (rhoella/rhoella#187): the host surface's
 * pluralRange must match the Ruby reference exactly across the oracle
 * cases (4,932 rows) — the per-locale category-pair tables, the numeric
 * derivation through the plural rules, the subtag ladder and the TR35
 * default (the end category) — plus the loud unknown-category contract.
 *
 *   node --experimental-strip-types --import tsx test_plural_ranges.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { pluralRange, CldrError, useCldrData } from "./src/index.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/plural-ranges-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    locale: string;
    start: string;
    end: string;
    want: string;
  }>;
};

// The pure evaluator (the #462 TR35 laws: integer-only ranges, unsigned
// operands, full-locale lookup): a native addon built from the pinned
// core follows the rs core's #462 port at the next core bump, so the
// pure reader is attached here (the native lane is exercised by
// test_native_cldr.ts).
useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

let checked = 0;
for (const c of oracle.cases) {
  assert.strictEqual(
    pluralRange(c.start, c.end, c.locale),
    c.want,
    `${c.kind} ${c.locale} ${c.start}+${c.end}`,
  );
  checked += 1;
}
assert.strictEqual(checked, 4932);

// The spelled-out laws.
assert.strictEqual(pluralRange(1, 2, "en"), "other");
assert.strictEqual(pluralRange(1, 2, "ru"), "few");
assert.strictEqual(pluralRange(1, 5, "ru"), "many");
assert.strictEqual(pluralRange(21, 22, "ru"), "few");
assert.strictEqual(pluralRange(0, 1, "ar"), "zero");
assert.strictEqual(pluralRange("one", "other", "en"), "other");
assert.strictEqual(pluralRange("one", "one", "en"), "one");
// The TR35 default: the end category.
assert.strictEqual(pluralRange("zero", "two", "en"), "two");
assert.strictEqual(pluralRange(1, 2, "bo"), "other");
assert.strictEqual(pluralRange(1, 2, "xx"), "other");
assert.strictEqual(pluralRange("one", "few", "xx"), "few");
// The subtag ladder.
assert.strictEqual(pluralRange(1, 2, "en-US"), "other");
assert.strictEqual(pluralRange(1, 2, "ru-RU"), "few");
assert.throws(
  () => pluralRange("bogus", 2, "en"),
  (err: unknown) =>
    err instanceof CldrError && err.message === 'unknown plural category "bogus"',
);

console.log("test_plural_ranges: ok");
