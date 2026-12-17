/**
 * The likely-subtags parity (rhoella/rhoella#209): the host surface's
 * maximizeLocale and minimizeLocale must match the Ruby reference
 * exactly across the oracle cases (1,156 rows) — TR35's Add Likely
 * Subtags lookup order, the Zzzz/ZZ stripping, the und filling and the
 * Remove Likely Subtags trials.
 *
 *   node --experimental-strip-types --import tsx test_likely_subtags.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { maximizeLocale, minimizeLocale, CldrError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/likely-subtags-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{ kind: string; scope: string; locale: string; favor?: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "maximize") {
    assert.strictEqual(maximizeLocale(c.locale), c.want, `maximize ${c.locale}`);
  } else if (c.kind === "minimize") {
    assert.strictEqual(
      minimizeLocale(c.locale, c.favor as string),
      c.want,
      `minimize ${c.locale} ${c.favor}`,
    );
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 1156);

// The spelled-out laws.
assert.strictEqual(maximizeLocale("en"), "en-Latn-US");
assert.strictEqual(maximizeLocale("zh-TW"), "zh-Hant-TW");
assert.strictEqual(maximizeLocale("und-TW"), "zh-Hant-TW");
assert.strictEqual(maximizeLocale("und-Arab-AF"), "fa-Arab-AF");
assert.strictEqual(maximizeLocale("en-ZZ"), "en-Latn-US");
assert.strictEqual(maximizeLocale("en-Latn-US"), "en-Latn-US");
assert.strictEqual(maximizeLocale("EN-us"), "en-Latn-US");
assert.strictEqual(maximizeLocale("en_US"), "en-Latn-US");
assert.strictEqual(maximizeLocale("xx"), null);
assert.strictEqual(minimizeLocale("zh-Hant"), "zh-TW");
assert.strictEqual(minimizeLocale("zh-TW"), "zh-TW");
assert.strictEqual(minimizeLocale("zh-TW", "script"), "zh-Hant");
assert.strictEqual(minimizeLocale("sr-ME"), "sr-ME");
assert.strictEqual(minimizeLocale("de-Latn-DE"), "de");
assert.strictEqual(minimizeLocale("xx"), null);
assert.throws(
  () => minimizeLocale("en", "x"),
  (err: unknown) =>
    err instanceof CldrError && err.message === 'unknown minimize favor "x" (region, script)',
);

console.log("test_likely_subtags: ok");
