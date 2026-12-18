/**
 * The language-matching parity (rhoella/rhoella#233): the host surface's
 * languageMatchDistance / languageMatching must match the Ruby reference
 * exactly across the oracle cases (2,601 rows) — the ordered pairs of the
 * 51-locale probe set — plus the whole record.
 *
 *   node --experimental-strip-types --import tsx test_language_matching.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { languageMatchDistance, languageMatching } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/language-matching-oracle.json", "utf8"),
) as {
  cldr_release: string;
  language_matching: Record<string, unknown>;
  cases: Array<{ kind: string; desired: string; supported: string; want: number }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(languageMatching(), oracle.language_matching);

let checked = 0;
for (const c of oracle.cases) {
  assert.strictEqual(
    languageMatchDistance(c.desired, c.supported),
    c.want,
    `${c.desired} -> ${c.supported}`,
  );
  checked += 1;
}
assert.strictEqual(checked, 2601);

// The spelled-out laws.
assert.strictEqual(languageMatchDistance("en-AU", "en-GB"), 3);
assert.strictEqual(languageMatchDistance("en-US", "en-GB"), 5);
assert.strictEqual(languageMatchDistance("es-419", "es-AR"), 4);
assert.strictEqual(languageMatchDistance("zh-Hant", "zh-Hans"), 54);
assert.strictEqual(languageMatchDistance("nb", "no"), 1);
assert.strictEqual(languageMatchDistance("ja-Hrkt", "ja-Jpan"), 5);
assert.strictEqual(languageMatchDistance("ja-Jpan", "ja-Hrkt"), 50);
assert.strictEqual(languageMatchDistance("und", "en"), 134);
assert.strictEqual(languageMatchDistance("en-AU", "en-AU"), 0);
assert.strictEqual((languageMatching().language_match as unknown[]).length, 381);

console.log("test_language_matching: ok");
