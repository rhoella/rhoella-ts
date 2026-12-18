/**
 * The character-fallbacks parity (rhoella/rhoella#230): the host surface's
 * characterFallback / characterFallbacks must match the Ruby reference
 * exactly across the oracle cases (173 rows) — the 169 code point lookups
 * and the 4 unknown-code probes — plus the whole map.
 *
 *   node --experimental-strip-types --import tsx test_character_fallbacks.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { characterFallback, characterFallbacks } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/character-fallbacks-oracle.json", "utf8"),
) as {
  cldr_release: string;
  fallbacks: Record<string, string[]>;
  cases: Array<{ kind: string; code: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(characterFallbacks(), oracle.fallbacks);

let checked = 0;
for (const c of oracle.cases) {
  assert.deepStrictEqual(characterFallback(c.code), c.want, `${c.kind} ${c.code}`);
  checked += 1;
}
assert.strictEqual(checked, 173);

// The spelled-out laws.
assert.deepStrictEqual(characterFallback("U+00AD"), ["-"]);
assert.deepStrictEqual(characterFallback("U+2015"), ["—", "-"]);
assert.deepStrictEqual(characterFallback("U+00A9"), ["(C)"]);
assert.deepStrictEqual(characterFallback("U+20B5"), ["¢", "Ȼ", "GHS"]);
assert.strictEqual(characterFallback("U+0000"), null);
assert.strictEqual(Object.keys(characterFallbacks()).length, 169);

console.log("test_character_fallbacks: ok");
