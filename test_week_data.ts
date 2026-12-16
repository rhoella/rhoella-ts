/**
 * The week-data parity (rhoella/rhoella#190): the host surface's
 * weekData must match the Ruby reference exactly across the oracle
 * cases (105 rows) — every baked locale's resolved weekData record, the
 * subtag ladder rows and the unknown-locale null.
 *
 *   node --experimental-strip-types --import tsx test_week_data.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { weekData } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/week-data-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{ kind: string; locale: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  assert.deepStrictEqual(weekData(c.locale), c.want, `${c.kind} ${c.locale}`);
  checked += 1;
}
assert.strictEqual(checked, 105);

// The spelled-out laws.
assert.deepStrictEqual(weekData("en"), {
  cldr_release: "49.0.0",
  locale: "en",
  region: "US",
  first_day: "sun",
  min_days: 1,
  weekend_start: "sat",
  weekend_end: "sun",
  week_of_preference: ["weekOfDate", "weekOfMonth"],
});
assert.strictEqual(weekData("en-GB")?.first_day, "mon");
assert.strictEqual(weekData("en-GB")?.min_days, 4);
assert.strictEqual(weekData("en-IN")?.weekend_start, "sun");
assert.strictEqual(weekData("en-IN")?.weekend_end, "sun");
assert.strictEqual(weekData("ar")?.region, "EG");
assert.strictEqual(weekData("ar")?.weekend_start, "fri");
assert.strictEqual(weekData("zh-Hant")?.region, "TW");
assert.strictEqual(weekData("es-419")?.region, "419");
assert.strictEqual(weekData("eo")?.region, "001");
assert.deepStrictEqual(weekData("fr-FR"), weekData("fr"));
assert.deepStrictEqual(weekData("zh-Hant-TW"), weekData("zh-Hant"));
assert.strictEqual(weekData("xx"), null);

console.log("test_week_data: ok");
