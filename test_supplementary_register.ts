/**
 * The CLDR supplementary register (rhoella/rhoella#495, #498): the
 * seven reference surfaces over the six sealed CLDR 49.1 supplemental
 * artifacts baked by rhoella-cldr 0.2.58 — scriptMetadata,
 * territoryInfo, primaryZone, calendarData, codeMappings, languageGroup
 * and languageGroups (port of the Ruby reference's Cldr accessors).
 *
 * Replays the oracle generated from the reference
 * (tools/register_oracle.rb → fixtures/supplementary-register-oracle.json:
 * 1,496 cases), plus the contract pins (record shapes, frozen
 * Data-layer records, the plain code lookup — no ladder, no fallback)
 * and the no-data law (CldrError without the sealed package).
 *
 *   node --experimental-strip-types --import tsx test_supplementary_register.ts
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  CldrError,
  calendarData,
  clearCldrData,
  codeMappings,
  languageGroup,
  languageGroups,
  primaryZone,
  scriptMetadata,
  territoryInfo,
  useCldrData,
} from "./src/index.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const attach = () =>
  useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

const rawOracle = readFileSync(path.join(ROOT, "fixtures", "supplementary-register-oracle.json"));
const oracle = JSON.parse(rawOracle.toString("utf-8")) as {
  generator: string;
  cldr_release: string;
  note: string;
  cases: Array<{ surface: string; arg: string; want: unknown }>;
};

// The oracle fixture is the published artifact: 1,496 cases, sha256
// f83410bf….
assert.equal(
  createHash("sha256").update(rawOracle).digest("hex"),
  "f83410bf3a17b16c424fb764c212f0fc86d171800e7eff69d730b439eb670e72",
  "fixtures/supplementary-register-oracle.json digest",
);
assert.equal(oracle.cldr_release, "49.1.0");
assert.equal(oracle.cases.length, 1496);

attach();

// ---- the oracle replay (1,496 cases) ---------------------------------------

const SURFACES: Record<string, (arg: string) => unknown> = {
  script_metadata: scriptMetadata,
  territory_info: territoryInfo,
  primary_zone: primaryZone,
  calendar_data: calendarData,
  code_mappings: codeMappings,
  language_group: languageGroup,
  language_groups: languageGroups,
};

const counts: Record<string, number> = {};
let replayed = 0;
for (const c of oracle.cases) {
  const fn = SURFACES[c.surface];
  assert.equal(typeof fn, "function", `unknown surface ${c.surface}`);
  assert.deepStrictEqual(fn(c.arg), c.want, `${c.surface}(${JSON.stringify(c.arg)})`);
  counts[c.surface] = (counts[c.surface] ?? 0) + 1;
  replayed += 1;
}
assert.equal(replayed, 1496);
assert.deepStrictEqual(counts, {
  script_metadata: 187,
  territory_info: 77,
  primary_zone: 15,
  calendar_data: 21,
  code_mappings: 495,
  language_group: 119,
  language_groups: 582,
});

// ---- hand-checked contract pins --------------------------------------------

// Script metadata: the 184 scripts (Latn, Arab as in the reference docs).
const latn = scriptMetadata("Latn") as Record<string, unknown>;
assert.equal(latn.rank, 2);
assert.equal(latn.age, "1.1");
assert.equal(latn.sample_char, "L");
assert.equal(latn.id_usage, "RECOMMENDED");
assert.equal(latn.rtl, "NO");
assert.equal(latn.has_case, "YES");
assert.equal(latn.shaping_req, "MIN");
assert.equal(latn.origin_country, "IT");
assert.equal(latn.likely_language, "en");
const arab = scriptMetadata("Arab") as Record<string, unknown>;
assert.equal(arab.rtl, "YES");
assert.equal(arab.has_case, "NO");
assert.equal(arab.shaping_req, "YES");
assert.equal(arab.origin_country, "SA");

// Territory info: population, gdp, literacy and the per-language records.
const de = territoryInfo("DE") as {
  population: number;
  gdp: number;
  literacy_percent: number;
  languages: Record<string, Record<string, unknown>>;
};
assert.equal(de.population, 84119100);
assert.equal(de.gdp, 5230000000000);
assert.equal(de.literacy_percent, 99);
assert.deepStrictEqual(de.languages.de, { population_percent: 91, official_status: "official" });
assert.deepStrictEqual((territoryInfo("ZZ") as { languages: unknown }).languages, {});

// Primary zones: only the eleven territories CLDR names carry one.
assert.equal(primaryZone("DE"), "Europe/Berlin");
assert.equal(primaryZone("US"), null);

// Calendar data: the 18 calendars and their eras.
assert.deepStrictEqual(calendarData("gregorian"), {
  calendar_system: "solar",
  eras: [
    { code: "bce", end: "0-12-31", aliases: ["bc"] },
    { code: "ce", start: "1-01-01", aliases: ["ad"] },
  ],
});
const japanese = calendarData("japanese") as {
  inherit_eras: { calendar: string };
  eras: Array<{ code: string }>;
};
assert.deepStrictEqual(japanese.inherit_eras, { calendar: "gregorian" });
assert.deepStrictEqual(japanese.eras.map((e) => e.code), ["meiji", "taisho", "showa", "heisei", "reiwa"]);
assert.deepStrictEqual((calendarData("generic") as { eras: unknown[] }).eras, []);

// Code mappings: territories (2-letter) and currencies (3-letter).
assert.deepStrictEqual(codeMappings("AD"), { alpha3: "AND", fips10: "AN", numeric: "020" });
assert.deepStrictEqual(codeMappings("ALL"), { numeric: "8" });
assert.deepStrictEqual(codeMappings("EA"), {});

// Language groups: the group → members and the language → groups inverse.
assert.deepStrictEqual(languageGroup("gem"), ["gme", "gmq", "gmw"]);
assert.deepStrictEqual(languageGroups("en"), ["gmw"]);
assert.deepStrictEqual(languageGroups("de"), ["gmw"]);
assert.deepStrictEqual(languageGroups("fr"), ["roa"]);

// The lookups are plain code lookups: unknown or empty codes answer null.
for (const fn of Object.values(SURFACES)) {
  assert.equal(fn("Xxxx"), null, `${fn.name}("Xxxx")`);
  assert.equal(fn(""), null, `${fn.name}("")`);
}

// The records are the Data-layer frozen objects, shared by identity.
assert.ok(Object.isFrozen(latn), "script record frozen");
assert.ok(Object.isFrozen(de.languages), "nested territory record frozen");
assert.ok(Object.isFrozen(languageGroup("gem")), "language group array frozen");
assert.strictEqual(scriptMetadata("Latn"), scriptMetadata("Latn"), "record identity");
assert.strictEqual(territoryInfo("DE"), territoryInfo("DE"), "record identity");
assert.strictEqual(languageGroup("gem"), languageGroup("gem"), "array identity");

// ---- the no-data law --------------------------------------------------------

clearCldrData();
for (const [name, fn] of Object.entries(SURFACES)) {
  assert.throws(() => fn(name === "script_metadata" ? "Latn" : "DE"), CldrError, `${name} without data`);
}

// A fresh source re-verifies the seals and the lookups answer again.
attach();
assert.equal(primaryZone("DE"), "Europe/Berlin");
assert.deepStrictEqual(languageGroups("en"), ["gmw"]);

console.log(
  `supplementary register oracle: ${replayed} cases match the reference ` +
    `(script_metadata 187, territory_info 77, primary_zone 15, calendar_data 21, ` +
    `code_mappings 495, language_group 119, language_groups 582); no-data law holds`,
);
