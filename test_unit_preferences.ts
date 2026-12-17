/**
 * The unit preferences parity (rhoella/rhoella#202): the host surface's
 * unitPreferences and unitPreference must match the Ruby reference
 * exactly across the oracle cases (3,972 rows) — the resolved territory
 * records, the 96-locale × 41-pair grid, the TR35 usage truncation, the
 * ladder and the unknown-locale null.
 *
 *   node --experimental-strip-types --import tsx test_unit_preferences.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { unitPreferences, unitPreference, CldrError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/unit-preferences-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    scope: string;
    locale: string;
    category?: string;
    usage?: string;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "preferences") {
    assert.deepStrictEqual(unitPreferences(c.locale), c.want, `preferences ${c.locale}`);
  } else if (c.kind === "preference") {
    assert.deepStrictEqual(
      unitPreference(c.category as string, c.locale, c.usage as string),
      c.want,
      `preference ${c.locale} ${c.category}/${c.usage}`,
    );
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 3972);

// The spelled-out laws.
assert.deepStrictEqual(unitPreferences("en")?.["length"]?.["default"], [
  { unit: "mile" },
  { unit: "foot" },
  { unit: "inch" },
]);
assert.deepStrictEqual(unitPreference("length", "en", "road"), [
  { unit: "mile", geq: 0.5 },
  { unit: "foot", geq: 100.0 },
  { unit: "foot", geq: 10.0 },
  { unit: "foot" },
]);
assert.deepStrictEqual(unitPreference("area", "en", "land"), [{ unit: "acre" }]);
assert.deepStrictEqual(
  unitPreference("area", "en", "land-agriculture-grain"),
  unitPreference("area", "en", "land"),
);
assert.deepStrictEqual(
  unitPreference("length", "en", "person-height-imperial"),
  unitPreference("length", "en", "person-height"),
);
assert.deepStrictEqual(
  unitPreference("length", "en", "unknown-usage-name"),
  unitPreference("length", "en"),
);
assert.deepStrictEqual(unitPreferences("en-001")?.["length"]?.["default"], [
  { unit: "kilometer" },
  { unit: "meter" },
  { unit: "centimeter" },
]);
assert.deepStrictEqual(unitPreferences("fr-CA")?.["length"]?.["person-height"], [
  { unit: "foot-and-inch", geq: 3.0 },
  { unit: "inch" },
]);
assert.deepStrictEqual(unitPreferences("ja")?.["temperature"]?.["default"], [
  { unit: "celsius" },
]);
assert.deepStrictEqual(unitPreferences("fr-FR"), unitPreferences("fr"));
assert.deepStrictEqual(unitPreferences("zh-Hant-TW"), unitPreferences("zh-Hant"));
assert.strictEqual(unitPreferences("xx"), null);
assert.strictEqual(unitPreference("length", "xx"), null);
assert.throws(
  () => unitPreference("bogus", "en"),
  (err: unknown) =>
    err instanceof CldrError &&
    err.message ===
      'unknown unit category "bogus" (area, concentration, consumption, duration, energy, force, length, mass, mass-density, power, pressure, speed, temperature, volume, year-duration)',
);

console.log("test_unit_preferences: ok");
