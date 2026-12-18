/**
 * The BCP 47 keywords and subdivision/zone aliases parity
 * (rhoella/rhoella#242): the host surface's bcp47Keyword / bcp47Keywords /
 * subdivisionAlias / zoneAlias must match the Ruby reference exactly
 * across the oracle cases (232 rows) plus the whole keyword registry.
 *
 *   node --experimental-strip-types --import tsx test_bcp47.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { bcp47Keyword, bcp47Keywords, subdivisionAlias, zoneAlias } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/bcp47-oracle.json", "utf8")) as {
  cldr_release: string;
  bcp47_keywords: Record<string, unknown>;
  cases: Array<{ kind: string; key?: string; code?: string; zone?: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(bcp47Keywords(), oracle.bcp47_keywords);

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "keyword") {
    assert.deepStrictEqual(bcp47Keyword(c.key as string), c.want, `keyword ${c.key}`);
  } else if (c.kind === "subdivision_alias") {
    assert.deepStrictEqual(subdivisionAlias(c.code as string), c.want, `subdivision ${c.code}`);
  } else if (c.kind === "zone_alias") {
    assert.deepStrictEqual(zoneAlias(c.zone as string), c.want, `zone ${c.zone}`);
  } else {
    assert.fail(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 232);

// The spelled-out laws.
const ca = bcp47Keyword("ca") as {
  description: string;
  alias: string;
  values: Record<string, Record<string, unknown>>;
};
assert.strictEqual(ca.description, "Calendar algorithm key");
assert.strictEqual(ca.alias, "calendar");
assert.strictEqual(ca.values.gregory.alias, "gregorian");
assert.strictEqual(ca.values.buddhist.description, "Thai Buddhist calendar");
assert.strictEqual(ca.values.islamicc.deprecated, true);
assert.strictEqual(ca.values.islamicc.preferred, "islamic-civil");
assert.ok(
  String((bcp47Keyword("m0") as { description: string }).description).startsWith(
    "Transform extension mechanism",
  ),
);
assert.strictEqual(bcp47Keyword("zz"), null);
const keywords = bcp47Keywords();
assert.strictEqual(Object.keys(keywords.u).length, 29);
assert.strictEqual(Object.keys(keywords.t).length, 8);
assert.deepStrictEqual(subdivisionAlias("cn11"), {
  replacement: "cnbj",
  reason: "deprecated",
});
assert.strictEqual(
  (subdivisionAlias("lud") as { replacement: string }).replacement,
  "lucl ludi lurd luvd luwi",
);
assert.strictEqual(subdivisionAlias("cn99"), null);
assert.deepStrictEqual(zoneAlias("Africa/Timbuktu"), {
  replacement: "Africa/Bamako",
  reason: "deprecated",
});
assert.strictEqual(
  (zoneAlias("CST6CDT") as { replacement: string }).replacement,
  "America/Chicago",
);
assert.strictEqual(zoneAlias("America/Nope"), null);

console.log("test_bcp47: ok");
