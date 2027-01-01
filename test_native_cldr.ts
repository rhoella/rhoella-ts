/**
 * Native CLDR parity (rhoella#31): the napi binding's full CLDR surface
 * against the pure TypeScript readers, over the sealed fixtures. Skips
 * cleanly when the addon is not built.
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadNapiAddon } from "./src/native.js";
import { NATIVE_CLDR_METHODS } from "./src/native-methods.js";
import * as Rhoella from "./src/index.js";

let addon: Record<string, (...args: unknown[]) => unknown>;
try {
  addon = loadNapiAddon() as Record<string, (...args: unknown[]) => unknown>;
} catch (error) {
  console.log(`skip: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(0);
}

// The routing table: every surface whose host export routes native must
// exist on the addon under the name the guard looks up. A drifted name
// makes the guard miss and the host silently runs the pure reader — the
// 0.3.15 units routing defect (the guards checked `unitName` where the
// napi macro exports `cldrUnitName`); no output test could see it,
// because the two lanes are byte-identical by contract.
for (const [surface, method] of Object.entries(NATIVE_CLDR_METHODS)) {
  assert.equal(typeof addon[method], "function",
    `the native routing table: ${surface} looks up ${method}, which the addon does not carry`);
}

const dir = path.join(process.cwd(), "fixtures/cldr");
if (!fs.existsSync(dir)) {
  console.log("skip: fixtures/cldr is absent");
  process.exit(0);
}

(addon.setCldrDataDir as (p: string) => void)(dir);
Rhoella.useCldrData((artifact) => fs.readFileSync(path.join(dir, artifact), "utf8"));

for (const locale of ["en", "fr", "de", "ja"]) {
  for (const n of [0, 1, 2, 5, 21, 100]) {
    assert.equal(
      (addon.spellout as (...a: unknown[]) => string)(n, locale, "spellout-cardinal"),
      Rhoella.spellout(n, { locale }),
      `spellout ${locale} ${n}`,
    );
    assert.equal(
      (addon.ordinal as (...a: unknown[]) => string)(n, locale, "spellout-ordinal"),
      Rhoella.ordinal(n, { locale }),
      `ordinal ${locale} ${n}`,
    );
  }
  assert.deepEqual(
    JSON.parse((addon.calendarSymbols as (...a: unknown[]) => string)(locale)),
    Rhoella.calendarSymbols(locale),
    `calendar ${locale}`,
  );
  assert.deepEqual(
    JSON.parse((addon.calendarSymbols as (...a: unknown[]) => string)(locale, "hebrew")),
    Rhoella.calendarSymbols(locale, "hebrew"),
    `calendar hebrew ${locale}`,
  );
  assert.equal(
    (addon.displayName as (...a: unknown[]) => string)( "de", locale, "language"),
    Rhoella.displayName("de", locale),
    `display ${locale}`,
  );
  assert.deepEqual(
    JSON.parse((addon.numberFormat as (...a: unknown[]) => string)(locale)),
    Rhoella.numberFormat(locale),
    `numberFormat ${locale}`,
  );
}

assert.equal(
  (addon.pluralCategory as (...a: unknown[]) => string)("1", "ru", "cardinal"),
  Rhoella.pluralCategory("1", "ru"),
);

// The #462 PluralRules laws on the native lane (core 0.3.79): unsigned
// operands, full-locale tables, integer-valued range operands.
for (const [n, loc, type, want] of [
  ["-1", "en", "ordinal", "one"],
  ["-2", "en", "ordinal", "two"],
  ["-3", "en", "ordinal", "few"],
  ["-3", "ar", "cardinal", "few"],
  ["1.5", "pt-PT", "cardinal", "other"],
  ["0.5", "pt", "cardinal", "one"],
  ["1", "pt-PT", "cardinal", "one"],
] as const) {
  assert.equal(
    (addon.pluralCategory as (...a: unknown[]) => string)(n, loc, type),
    want,
    `pluralCategory ${n} ${loc} ${type}`,
  );
  assert.equal(Rhoella.pluralCategory(n, loc, type), want, `pluralCategory host ${n} ${loc} ${type}`);
}
for (const [start, end, loc, want] of [
  ["1", "1", "be", "one"],
  ["1.5", "2.5", "be", "other"],
  ["1.5", "2.5", "lt", "many"],
  ["1", "2", "ru", "few"],
  ["2", "5", "ru", "many"],
  ["11", "21", "ru", "one"],
  ["0", "1", "ar", "zero"],
  ["2", "5", "ar", "few"],
] as const) {
  assert.equal(
    (addon.cldrPluralRange as (...a: unknown[]) => string)(start, end, loc),
    want,
    `pluralRange ${start}..${end} ${loc}`,
  );
  assert.equal(Rhoella.pluralRange(start, end, loc), want, `pluralRange host ${start}..${end} ${loc}`);
}
assert.equal(
  (addon.list as (...a: unknown[]) => string)(JSON.stringify(["a", "b", "c"]), "en", "and", "standard"),
  Rhoella.list(["a", "b", "c"]),
);
assert.equal((addon.cldrVerify as () => boolean)(), true);

// The unit vocabulary: binding vs host routing (which itself dispatches
// to the binding), including a counted compound and the subtag ladder.
for (const unit of ["length-kilometer", "speed-kilometer-per-hour", "mass-kilogram"]) {
  for (const form of ["long", "short", "narrow"]) {
    assert.equal(
      (addon.cldrUnitName as (...a: unknown[]) => unknown)(unit, "be", form),
      Rhoella.unitName(unit, "be", form),
      `unitName ${unit} ${form}`,
    );
    for (const count of ["0", "1", "2", "5", "21", "1.5"]) {
      assert.equal(
        (addon.cldrUnitPattern as (...a: unknown[]) => unknown)(unit, count, "ru", form),
        Rhoella.unitPattern(unit, count, "ru", form),
        `unitPattern ${unit} ${count} ${form}`,
      );
    }
  }
}
for (const compound of ["per", "times", "power2", "power3"]) {
  assert.equal(
    (addon.cldrUnitCompoundPattern as (...a: unknown[]) => unknown)(compound, null, "de", "long"),
    Rhoella.unitCompoundPattern(compound, null, "de", "long"),
    `compound ${compound}`,
  );
}
assert.equal(
  (addon.cldrUnitCompoundPattern as (...a: unknown[]) => unknown)("power2", "1", "en-US", "long"),
  Rhoella.unitCompoundPattern("power2", "1", "en-US", "long"),
  "compound power2/1",
);
assert.equal((addon.cldrUnitName as (...a: unknown[]) => unknown)("length-kilometer", "no", "long"), null, "no ladder");

// The RBNF discovery surface: binding vs host routing (which dispatches
// to the binding through the routing table) — the loud contract too.
for (const locale of ["en", "de", "ru", "ja", "da"]) {
  assert.deepEqual(
    JSON.parse((addon.cldrRbnfRulesets as (...a: unknown[]) => string)(locale)),
    Rhoella.rbnfRulesets(locale),
    `rbnfRulesets ${locale}`,
  );
}
const deRulesets = Rhoella.rbnfRulesets("de").rulesets;
assert.ok(deRulesets.includes("spellout-cardinal-feminine"), "de carries the feminine cardinal");
assert.equal((addon.spellout as (...a: unknown[]) => string)(42, "de", "spellout-cardinal-feminine"),
  Rhoella.spellout(42, { locale: "de", ruleset: "spellout-cardinal-feminine" }), "render de feminine");
assert.throws(() => Rhoella.rbnfRulesets("xx"), /no baked rbnf data for locale "xx"/, "loud locale");
assert.equal(Rhoella.spellout(1.5), "one point five", "fraction spellout");
assert.equal(
  (addon.spelloutDecimal as (...a: unknown[]) => string)("1.5", "en-US", "spellout-cardinal"),
  Rhoella.spellout(1.5),
  "decimal native parity",
);

// The currency vocabulary: binding vs host routing (which dispatches
// to the binding through the routing table) — the CLDR symbol fallback
// laws and the loud contract included.
for (const locale of ["en", "fr", "de", "ja", "ru", "ar"]) {
  for (const code of ["USD", "EUR", "JPY", "TRY", "RUB", "XXX"]) {
    assert.equal(
      (addon.cldrCurrencyName as (...a: unknown[]) => unknown)(code, locale),
      Rhoella.currencyName(code, locale),
      `currencyName ${code}/${locale}`,
    );
    for (const form of ["standard", "narrow"]) {
      assert.equal(
        (addon.cldrCurrencySymbol as (...a: unknown[]) => unknown)(code, locale, form),
        Rhoella.currencySymbol(code, locale, form),
        `currencySymbol ${code}/${locale}/${form}`,
      );
    }
    for (const count of ["0", "1", "2", "5", "21", "1.5"]) {
      assert.equal(
        (addon.cldrCurrencyPattern as (...a: unknown[]) => unknown)(code, count, locale),
        Rhoella.currencyPattern(code, count, locale),
        `currencyPattern ${code}/${count}/${locale}`,
      );
    }
  }
}
assert.equal(Rhoella.currencySymbol("TRY", "fr"), "TRY", "the ISO-code symbol fallback");
assert.equal(Rhoella.currencyName("USD", "no"), null, "currency no ladder");
assert.throws(() => Rhoella.currencyName("ZZZ"), /no currency "ZZZ"/, "loud code");
assert.throws(() => Rhoella.currencySymbol("USD", "en-US", "wide"), /unknown currency form/, "loud form");

// The date/time format patterns: binding vs host routing — the loud
// contract and the lookup-miss law included.
for (const locale of ["en", "fr", "de", "ja", "ru", "ar"]) {
  for (const kind of ["date", "time", "datetime"]) {
    for (const width of ["full", "long", "medium", "short"]) {
      assert.equal(
        (addon.cldrDatePattern as (...a: unknown[]) => unknown)(locale, kind, width),
        Rhoella.datePattern(locale, kind, width),
        `datePattern ${locale}/${kind}/${width}`,
      );
    }
  }
  for (const skeleton of ["yMd", "yMMMd", "yMMMMd", "E"]) {
    assert.equal(
      (addon.cldrDateSkeleton as (...a: unknown[]) => unknown)(locale, skeleton),
      Rhoella.dateSkeleton(locale, skeleton),
      `dateSkeleton ${locale}/${skeleton}`,
    );
  }
}
assert.equal(Rhoella.datePattern("no"), null, "date no ladder");
assert.equal(Rhoella.dateSkeleton("en", "no-such"), null, "skeleton lookup miss");
assert.throws(() => Rhoella.datePattern("en-US", "week"), /unknown date kind/, "loud kind");

// The relative-date vocabulary: binding vs host routing — the loud
// contract and the lookup-miss law included.
for (const locale of ["en", "fr", "de", "ja", "ru", "ar"]) {
  for (const field of ["year", "month", "week", "day", "hour"]) {
    assert.equal(
      (addon.cldrDateFieldName as (...a: unknown[]) => unknown)(field, locale),
      Rhoella.dateFieldName(field, locale),
      `dateFieldName ${field}/${locale}`,
    );
    for (const offset of [-2, -1, 0, 1, 2]) {
      assert.equal(
        (addon.cldrRelativeDate as (...a: unknown[]) => unknown)(field, offset, locale),
        Rhoella.relativeDate(field, offset, locale),
        `relativeDate ${field}/${offset}/${locale}`,
      );
    }
    for (const direction of ["future", "past"]) {
      for (const count of ["1", "2", "5", "21"]) {
        assert.equal(
          (addon.cldrRelativeTimePattern as (...a: unknown[]) => unknown)(field, count, locale, direction),
          Rhoella.relativeTimePattern(field, count, locale, direction),
          `relativeTimePattern ${field}/${count}/${direction}/${locale}`,
        );
      }
    }
  }
}
assert.equal(Rhoella.relativeDate("day", -2, "en"), null, "lookup miss");
assert.equal(Rhoella.dateFieldName("day", "no"), null, "no ladder");
assert.throws(() => Rhoella.dateFieldName("decade"), /unknown date field/, "loud field");

// The delimiters family through the binding (rhoella#93): the host
// export routes it through the routing table.
for (const locale of ["en", "de", "fr", "ja"]) {
  assert.deepEqual(
    JSON.parse((addon.cldrDelimiters as (...a: unknown[]) => string)(locale)),
    Rhoella.delimiters(locale),
    `delimiters ${locale}`,
  );
}
assert.equal((addon.cldrDelimiters as (...a: unknown[]) => unknown)("xx"), null, "delimiters no ladder");

// The CLDR 49.1.0 surfaces: subdivision display names, number patterns
// and the locale display pattern — binding vs host routing (which
// itself dispatches through the routing table).
for (const locale of ["en", "fr", "de", "ja", "ru", "ar", "zh", "en-GB", "xx", "bo"]) {
  const names = (addon.cldrSubdivisionNames as (...a: unknown[]) => string | null)(locale);
  assert.deepEqual(
    names == null ? null : JSON.parse(names),
    Rhoella.subdivisionNames(locale),
    `subdivisionNames ${locale}`,
  );
  for (const code of ["ad02", "gbeng", "usca", "nope", "gb"]) {
    assert.equal(
      (addon.cldrSubdivisionName as (...a: unknown[]) => unknown)(code, locale),
      Rhoella.subdivisionName(code, locale),
      `subdivisionName ${code}/${locale}`,
    );
  }
}
for (const locale of ["en", "fr", "de", "ja", "ru", "ar", "hi", "en-GB", "xx"]) {
  const patterns = (addon.cldrNumberPatterns as (...a: unknown[]) => string | null)(locale);
  assert.deepEqual(
    patterns == null ? null : JSON.parse(patterns),
    Rhoella.numberPatterns(locale),
    `numberPatterns ${locale}`,
  );
  const display = (addon.cldrLocaleDisplayPattern as (...a: unknown[]) => string | null)(locale);
  assert.deepEqual(
    display == null ? null : JSON.parse(display),
    Rhoella.localeDisplayPattern(locale),
    `localeDisplayPattern ${locale}`,
  );
}
// The adjacent-use case surfaces (rhoella/rhoella-ts#136,
// rhoella/rhoella#495; core 0.3.83): case mapping, the catalog workflow
// toolkit and the supplementary register — the binding vs the pure-TS
// lane, over the oracles.
{
  const jsonOrNull = (raw: string | null | undefined): unknown =>
    raw == null ? null : JSON.parse(raw);

  const cm = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "fixtures", "case-oracle.json"), "utf8"),
  ) as { cases: Array<{ locale: string; type: string; input: number[]; output: number[] }> };
  for (const c of cm.cases) {
    const locale = c.locale === "und" ? null : c.locale;
    const text = String.fromCodePoint(...c.input);
    const got = (addon.caseMap as (...a: unknown[]) => string)(text, locale, c.type);
    assert.strictEqual(got, Rhoella.caseMap(text, locale, c.type), `caseMap ${c.type} ${c.locale}`);
  }
  assert.throws(
    () => (addon.caseMap as (...a: unknown[]) => string)("a", null, "swap"),
    /unknown case_map type/,
    "caseMap unknown kind",
  );

  // The binding returns the core's report objects; the host surfaces
  // return the findings / changes arrays (the reference shapes).
  const qaSource =
    "greet = Hello { $name }\nitems = { NUMBER($n) ->\n    [one] One\n   *[other] Many\n}\n";
  const qaTarget = "greet = Salut\nitems = { NUMBER($n) ->\n   *[other] Beaucoup\n}\n";
  const qaReport = JSON.parse(
    (addon.qaCatalog as (...a: unknown[]) => string)(qaSource, qaTarget, "en", "pl"),
  ) as { findings: unknown[] };
  assert.deepStrictEqual(
    qaReport.findings,
    Rhoella.qaCatalog(qaSource, qaTarget, "en", "pl"),
    "qaCatalog parity",
  );
  const diffReport = JSON.parse(
    (addon.diffCatalog as (...a: unknown[]) => string)("a = One\nb = Two\n", "a = Un\nc = Trois\n"),
  ) as { changes: unknown[] };
  assert.deepStrictEqual(
    diffReport.changes,
    Rhoella.diffCatalog("a = One\nb = Two\n", "a = Un\nc = Trois\n"),
    "diffCatalog parity",
  );
  for (const text of ["Hello, world!", "a=one $name { $count } -term", "日本語 😀", ""]) {
    assert.strictEqual(
      (addon.pseudoLocalize as (...a: unknown[]) => string)(text),
      Rhoella.pseudoLocalize(text),
      "pseudoLocalize parity",
    );
  }

  const reg = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "fixtures", "supplementary-register-oracle.json"), "utf8"),
  ) as { cases: Array<{ surface: string; arg: string; want: unknown }> };
  const napiName: Record<string, string> = {
    script_metadata: "cldrScriptMetadata",
    territory_info: "cldrTerritoryInfo",
    primary_zone: "cldrPrimaryZone",
    calendar_data: "cldrCalendarData",
    code_mappings: "cldrCodeMappings",
    language_group: "cldrLanguageGroup",
    language_groups: "cldrLanguageGroups",
  };
  const host: Record<string, (arg: string) => unknown> = {
    script_metadata: Rhoella.scriptMetadata,
    territory_info: Rhoella.territoryInfo,
    primary_zone: Rhoella.primaryZone,
    calendar_data: Rhoella.calendarData,
    code_mappings: Rhoella.codeMappings,
    language_group: Rhoella.languageGroup,
    language_groups: Rhoella.languageGroups,
  };
  for (const c of reg.cases) {
    const fn = addon[napiName[c.surface]!] as (...a: unknown[]) => string | null;
    assert.deepStrictEqual(
      jsonOrNull(fn(c.arg)),
      host[c.surface]!(c.arg),
      `${c.surface}(${JSON.stringify(c.arg)}) parity`,
    );
    assert.deepStrictEqual(
      jsonOrNull(fn(c.arg)),
      c.want,
      `${c.surface}(${JSON.stringify(c.arg)}) oracle`,
    );
  }
}

console.log("native CLDR parity OK");
