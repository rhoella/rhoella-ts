/**
 * The measurement-data parity (rhoella/rhoella#212): the host surface's
 * measurementData must match the Ruby reference exactly across the
 * oracle cases (105 rows) — every baked locale's resolved measurementData
 * record, the subtag ladder rows and the unknown-locale null.
 *
 *   node --experimental-strip-types --import tsx test_measurement_data.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { measurementData } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/measurement-data-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{ kind: string; locale: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  assert.deepStrictEqual(measurementData(c.locale), c.want, `${c.kind} ${c.locale}`);
  checked += 1;
}
assert.strictEqual(checked, 105);

// The spelled-out laws.
const en = measurementData("en") as Record<string, unknown>;
assert.strictEqual(en["region"], "US");
assert.strictEqual(en["measurement_system"], "US");
assert.strictEqual(en["temperature_system"], "US");
assert.strictEqual(en["paper_size"], "US-Letter");
assert.strictEqual((measurementData("en-GB") as Record<string, unknown>)["measurement_system"], "UK");
assert.strictEqual((measurementData("en-CA") as Record<string, unknown>)["paper_size"], "US-Letter");
assert.strictEqual((measurementData("en-001") as Record<string, unknown>)["measurement_system"], "metric");
const my = measurementData("my") as Record<string, unknown>;
assert.strictEqual(my["region"], "MM");
assert.strictEqual(my["measurement_system"], "UK");
assert.strictEqual(my["temperature_system"], "metric");
assert.deepStrictEqual(measurementData("fr-FR"), measurementData("fr"));
assert.deepStrictEqual(measurementData("zh-Hant-TW"), measurementData("zh-Hant"));
assert.strictEqual(measurementData("xx"), null);

console.log("test_measurement_data: ok");
