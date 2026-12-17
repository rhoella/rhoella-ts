/**
 * The day-period rules parity (rhoella/rhoella#199): the host surface's
 * dayPeriodRules and dayPeriod must match the Ruby reference exactly
 * across the oracle cases (1,523 rows) — the rule tables per locale, the
 * time-to-period evaluation (fixed at points first, then the covering
 * interval), the selection variant, the ladder and the TR35 am/pm
 * fallback.
 *
 *   node --experimental-strip-types --import tsx test_day_periods.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { dayPeriod, dayPeriodRules, CldrError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/day-periods-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    scope: string;
    locale: string;
    time?: string;
    type?: string;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "rules") {
    assert.deepStrictEqual(dayPeriodRules(c.locale), c.want, `rules ${c.locale}`);
  } else if (c.kind === "day_period") {
    assert.strictEqual(
      dayPeriod(c.time as string, c.locale, c.type as string),
      c.want,
      `day_period ${c.locale} ${c.time} ${c.type}`,
    );
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 1523);

// The spelled-out laws.
assert.strictEqual(dayPeriod("00:00", "en"), "midnight");
assert.strictEqual(dayPeriod("00:01", "en"), "morning1");
assert.strictEqual(dayPeriod("12:00", "en"), "noon");
assert.strictEqual(dayPeriod("12:01", "en"), "afternoon1");
assert.strictEqual(dayPeriod("21:00", "en"), "night1");
assert.strictEqual(dayPeriod("23:00", "bg"), "night1");
assert.strictEqual(dayPeriod("03:59", "bg"), "night1");
assert.strictEqual(dayPeriod("04:00", "bg"), "morning1");
assert.strictEqual(dayPeriod("23:00", "ja"), "night2");
assert.strictEqual(dayPeriod("12:00", "en", "selection"), "afternoon1");
assert.strictEqual(dayPeriod("00:00", "en", "selection"), "morning1");
assert.strictEqual(dayPeriod("10:00", "be"), "am");
assert.strictEqual(dayPeriod("13:00", "be"), "pm");
assert.strictEqual(dayPeriod("12:00", "xx"), "pm");
assert.strictEqual(dayPeriodRules("be"), null);
assert.strictEqual(dayPeriodRules("xx"), null);
assert.throws(
  () => dayPeriod("12:00", "en", "other"),
  (err: unknown) =>
    err instanceof CldrError &&
    err.message === 'unknown day period rule type "other" (format, selection)',
);
assert.throws(
  () => dayPeriod("25:00", "en"),
  (err: unknown) =>
    err instanceof CldrError && err.message === 'invalid time "25:00" (HH:MM, 00:00-23:59)',
);

console.log("test_day_periods: ok");
