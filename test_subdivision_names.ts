/**
 * The subdivision-names parity (rhoella/rhoella#435): the host surface's
 * subdivisionNames / subdivisionName must match the Ruby reference
 * exactly across the oracle cases (122 rows) — every baked locale's
 * record, the subtag ladder, the localized gb* names and the unknown
 * code/locale nils.
 *
 *   node --experimental-strip-types --import tsx test_subdivision_names.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { subdivisionName, subdivisionNames } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const oracle = JSON.parse(readFileSync("fixtures/subdivision-names-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{ kind: string; locale: string; code?: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "subdivision_name") {
    assert.strictEqual(
      subdivisionName(c.code!, c.locale),
      c.want,
      `${c.kind} ${c.code} ${c.locale}`,
    );
  } else {
    assert.deepStrictEqual(subdivisionNames(c.locale), c.want, `${c.kind} ${c.locale}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 122);

// The spelled-out laws.
const en = subdivisionNames("en") as {
  locale: string;
  inherited_from: string;
  names: Record<string, string>;
};
assert.strictEqual(en.locale, "en");
assert.strictEqual(en.inherited_from, "en");
assert.strictEqual(Object.keys(en.names).length, 5425);
assert.strictEqual(en.names["ad02"], "Canillo");
assert.strictEqual(en.names["gbeng"], "England");
assert.strictEqual(subdivisionName("usca", "en-US"), "California");
assert.strictEqual(subdivisionName("gbeng", "fr"), "Angleterre");
assert.strictEqual(subdivisionName("gbwls", "ja"), "ウェールズ");
assert.strictEqual(subdivisionName("ad02", "de"), null);
assert.strictEqual(subdivisionName("zzzz", "en"), null);
assert.strictEqual(subdivisionName("gbeng", "bo"), null);
assert.strictEqual(subdivisionName("gbeng", "xx"), null);
const enGb = subdivisionNames("en-GB") as {
  inherited_from: string;
  names: Record<string, string>;
};
assert.strictEqual(enGb.inherited_from, "en");
assert.deepStrictEqual(enGb.names, en.names);
assert.deepStrictEqual(subdivisionNames("fr-FR"), subdivisionNames("fr"));
assert.strictEqual(subdivisionNames("xx"), null);
assert.strictEqual(subdivisionNames("bo"), null);

console.log("test_subdivision_names: ok");
