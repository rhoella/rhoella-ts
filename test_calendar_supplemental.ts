/**
 * The supplemental calendar vocabulary parity (rhoella/rhoella#196): the
 * host surface's calendarPreference and timeData must match the Ruby
 * reference exactly across the oracle cases (210 rows) — the per-locale
 * calendar preference lists and hour-cycle records, the subtag ladder
 * rows and the unknown-locale null.
 *
 *   node --experimental-strip-types --import tsx test_calendar_supplemental.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { calendarPreference, timeData } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/calendar-supplemental-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{ kind: string; scope: string; locale: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "calendar_preference") {
    assert.deepStrictEqual(calendarPreference(c.locale), c.want, `${c.kind} ${c.locale}`);
  } else if (c.kind === "time_data") {
    assert.deepStrictEqual(timeData(c.locale), c.want, `${c.kind} ${c.locale}`);
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 210);

// The spelled-out laws.
assert.deepStrictEqual(calendarPreference("ja"), ["gregorian", "japanese"]);
assert.deepStrictEqual(calendarPreference("th"), ["buddhist", "gregorian"]);
assert.deepStrictEqual(calendarPreference("zh-Hant"), ["gregorian", "roc", "chinese"]);
assert.deepStrictEqual(calendarPreference("en"), ["gregorian"]);
assert.deepStrictEqual(timeData("en"), {
  preferred: "h",
  allowed: ["h", "hb", "H", "hB"],
});
assert.deepStrictEqual(timeData("en-GB"), {
  preferred: "H",
  allowed: ["H", "h", "hb", "hB"],
});
assert.deepStrictEqual(timeData("fr-CA"), {
  preferred: "H",
  allowed: ["H", "h", "hB"],
});
assert.deepStrictEqual(timeData("es"), {
  preferred: "H",
  allowed: ["H", "h", "hB", "hb"],
});
assert.strictEqual((timeData("es-419") as { preferred: string }).preferred, "h");
assert.strictEqual(calendarPreference("xx"), null);
assert.strictEqual(timeData("xx"), null);

console.log("test_calendar_supplemental: ok");
