/**
 * The non-gregorian calendar parity (rhoella/rhoella#169): the host
 * surface's calendarSymbols(locale, calendar) must match the Ruby
 * reference exactly across the oracle cases — 204 full symbol tables
 * (17 calendars × the 12 CORE_LOCALES) and 1,632 month-1 probes (96
 * locales × 17 calendars) — plus the subtag ladder, the unknown-calendar
 * loudness and the locale-miss nil.
 *
 *   node --experimental-strip-types --import tsx test_calendar.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { calendarSymbols, CldrError } from "./src/index.js";
import { CALENDARS } from "./src/cldr.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/calendar-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{ kind: string; locale: string; calendar: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

const month1 = (locale: string, calendar?: string): string | null => {
  const table = calendarSymbols(locale, calendar) as {
    months?: { format?: { wide?: Record<string, string> } };
  } | null;
  return table?.months?.format?.wide?.["1"] ?? null;
};

let checked = 0;
let tables = 0;
for (const c of oracle.cases) {
  if (c.kind === "table") {
    assert.deepStrictEqual(
      calendarSymbols(c.locale, c.calendar),
      c.want,
      `table ${c.locale} ${c.calendar}`,
    );
    tables += 1;
  } else if (c.kind === "month") {
    assert.strictEqual(
      month1(c.locale, c.calendar),
      c.want,
      `month ${c.locale} ${c.calendar}`,
    );
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(tables, 204);
assert.strictEqual(checked, 1836);
assert.strictEqual(CALENDARS.length, 17);

// The spelled-out laws: the default gregorian table is unchanged, the
// calendar-specific shapes, the subtag ladder, the lookups and the
// loud unknown-calendar error.
assert.strictEqual(month1("en"), "January");
assert.strictEqual(month1("en", "gregorian"), "January");
assert.strictEqual(month1("en", "hebrew"), "Tishri");
assert.strictEqual(month1("en", "islamic"), "Muharram");
assert.strictEqual(month1("zh", "chinese"), "正月");
assert.strictEqual(month1("en-US", "buddhist"), "January");
assert.deepStrictEqual(calendarSymbols("en", "chinese")?.["eras"], {
  wide: {},
  abbreviated: {},
  narrow: {},
});
const jp = calendarSymbols("en", "japanese") as {
  eras?: { abbreviated?: Record<string, string> };
};
assert.strictEqual(jp.eras?.abbreviated?.["236"], "Reiwa");
const hebrew = calendarSymbols("en", "hebrew") as {
  months?: { format?: { wide?: Record<string, string> } };
};
assert.strictEqual(hebrew.months?.format?.wide?.["7-yeartype-leap"], "Adar II");
assert.strictEqual(calendarSymbols("xx", "buddhist"), null);
assert.throws(
  () => calendarSymbols("en", "mayan"),
  (err: unknown) =>
    err instanceof CldrError &&
    err.message ===
      'unknown calendar "mayan" (gregorian, buddhist, chinese, coptic, dangi, ' +
        "ethiopic, ethiopic-amete-alem, hebrew, indian, islamic, islamic-civil, " +
        "islamic-rgsa, islamic-tbla, islamic-umalqura, japanese, persian, roc)",
);

console.log("test_calendar: ok");
