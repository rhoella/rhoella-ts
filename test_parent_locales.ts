/**
 * The parent-locales parity (rhoella/rhoella#206): the host surface's
 * parentLocale and collationParent must match the Ruby reference
 * exactly across the oracle cases (359 rows) — the explicit overrides,
 * the nonlikelyScript rule, the default truncation and the collation
 * overrides.
 *
 *   node --experimental-strip-types --import tsx test_parent_locales.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { parentLocale, collationParent } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/parent-locales-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{ kind: string; scope: string; locale: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "parent_locale") {
    assert.strictEqual(parentLocale(c.locale), c.want, `parent_locale ${c.locale}`);
  } else if (c.kind === "collation_parent") {
    assert.strictEqual(collationParent(c.locale), c.want, `collation_parent ${c.locale}`);
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 359);

// The spelled-out laws.
assert.strictEqual(parentLocale("en-AU"), "en-001");
assert.strictEqual(parentLocale("es-AR"), "es-419");
assert.strictEqual(parentLocale("zh-Hant"), "und");
assert.strictEqual(parentLocale("zh-Hant-MO"), "zh-Hant-HK");
assert.strictEqual(parentLocale("hi-Latn"), "en-IN");
assert.strictEqual(parentLocale("en-US"), "en");
assert.strictEqual(parentLocale("en_GB"), "en-001");
assert.strictEqual(parentLocale("en-Latn-US"), "en-Latn");
assert.strictEqual(parentLocale("en-Latn"), "en");
assert.strictEqual(parentLocale("ru-Latn"), "und");
assert.strictEqual(parentLocale("en"), "und");
assert.strictEqual(parentLocale("und"), "und");
assert.strictEqual(parentLocale("xx-YY"), "xx");
assert.strictEqual(parentLocale("xx"), "und");
assert.strictEqual(parentLocale("zh-Hant-TW"), "zh-Hant");

assert.strictEqual(collationParent("yue"), "zh-Hant");
assert.strictEqual(collationParent("yue-CN"), "zh-Hans");
assert.strictEqual(collationParent("yue-Hant-CN"), null);
assert.strictEqual(collationParent("en"), null);

console.log("test_parent_locales: ok");
