/**
 * Unicode 18.0.0 locale-aware case mapping (rhoella/rhoella#495,
 * rhoella/rhoella#496): caseMap(text, locale, kind) — the `upper`,
 * `lower`, `title` and `fold` mappings over the sealed casing.json
 * tables (the simple UnicodeData.txt mappings, the SpecialCasing.txt
 * unconditional and conditional entries, the CaseFolding.txt C+F and
 * Turkic T maps) and the Unicode properties of unicode-properties.json
 * (Cased, Case_Ignorable, Soft_Dotted, Canonical_Combining_Class). No
 * host case function is consulted: the tables are the data.
 *
 * Replays the oracle generated from the Ruby reference
 * (tools/case_oracle.rb → fixtures/case-oracle.json: 8,737 cases across
 * the locales und, tr, az, lt, el and the four types), plus the
 * hand-checked contract cases, the table provenance counts and the
 * no-data law (empty text works without the package; everything else
 * reads the sealed artifacts and raises CldrError without them).
 *
 *   node --experimental-strip-types --import tsx test_case_map.ts
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { Cldr, CldrError, caseMap, clearCldrData, useCldrData } from "./src/index.js";
import { Context } from "./src/context.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const attach = () =>
  useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

interface OracleCase {
  locale: string;
  type: "upper" | "lower" | "title" | "fold";
  input: number[];
  output: number[];
}

const rawOracle = readFileSync(path.join(ROOT, "fixtures", "case-oracle.json"));
const oracle = JSON.parse(rawOracle.toString("utf-8")) as {
  generator: string;
  unicode_version: string;
  cldr_release: string;
  note: string;
  cases: OracleCase[];
};

// The oracle fixture is the published artifact: 8,737 cases, UCD 18.0.0,
// sha256 d70f7c33….
assert.equal(
  createHash("sha256").update(rawOracle).digest("hex"),
  "d70f7c33df6d6fcd5feb26a255c620c27e006aa79acbf4e3a4530fcc0ef734e8",
  "fixtures/case-oracle.json digest",
);
assert.equal(oracle.unicode_version, "18.0.0");
assert.equal(oracle.cldr_release, "49.1.0");
assert.equal(oracle.cases.length, 8737);

attach();
assert.equal(Cldr.release(), oracle.cldr_release);

// ---- the baked tables ------------------------------------------------------

const casing = Cldr.casing() as {
  unicode_version: string;
  simple: { upper: Record<string, string>; lower: Record<string, string>; title: Record<string, string> };
  special: unknown[];
  folding: { default: Record<string, string[]>; turkic: Record<string, string[]> };
};
assert.equal(casing.unicode_version, "18.0.0");
assert.equal(Object.keys(casing.simple.upper).length, 1525, "simple upper mappings");
assert.equal(Object.keys(casing.simple.lower).length, 1508, "simple lower mappings");
assert.equal(Object.keys(casing.simple.title).length, 1529, "simple title mappings");
assert.equal(casing.special.length, 120, "SpecialCasing entries");
assert.equal(Object.keys(casing.folding.default).length, 1606, "CaseFolding C+F entries");
assert.equal(Object.keys(casing.folding.turkic).length, 2, "CaseFolding Turkic entries");

// ---- the oracle replay (8,737 cases) ---------------------------------------

const fromCodePoints = (cps: number[]) => String.fromCodePoint(...cps);
const codePoints = (s: string) => Array.from(s, (c) => c.codePointAt(0) as number);
const locales = new Set(oracle.cases.map((c) => c.locale));
for (const locale of ["und", "tr", "az", "lt", "el"]) assert.ok(locales.has(locale), `oracle locale ${locale}`);
const types = new Set(oracle.cases.map((c) => c.type));
assert.deepStrictEqual([...types].sort(), ["fold", "lower", "title", "upper"]);

let replayed = 0;
for (const c of oracle.cases) {
  const locale = c.locale === "und" ? null : c.locale;
  const got = codePoints(caseMap(fromCodePoints(c.input), locale, c.type));
  assert.deepStrictEqual(got, c.output, `${c.type} ${c.locale} ${JSON.stringify(c.input)}`);
  replayed += 1;
}
assert.equal(replayed, 8737);

// ---- hand-checked contract cases -------------------------------------------

const hexes = (s: string) => codePoints(s).map((c) => c.toString(16).toUpperCase().padStart(4, "0"));

// Full multi-character expansions.
assert.equal(caseMap("ß", null, "upper"), "SS");
assert.deepStrictEqual(hexes(caseMap("İ", null, "lower")), ["0069", "0307"]);
assert.equal(caseMap("ẞ", null, "lower"), "ß");
// Simple title: digraphs (ǆ U+01C6 → ǅ U+01C5, upper Ǆ U+01C4).
assert.equal(caseMap("ǆ", null, "title"), "ǅ");
assert.equal(caseMap("ǆ", null, "upper"), "Ǆ");
// Turkish / Azeri special casing.
assert.equal(caseMap("i", "tr", "upper"), "İ");
assert.equal(caseMap("i", "az", "upper"), "İ");
assert.equal(caseMap("I", "tr", "lower"), "ı");
assert.equal(caseMap("I", "az", "lower"), "ı");
assert.equal(caseMap("I", null, "lower"), "i");
assert.equal(caseMap("ı", "tr", "upper"), "I");
// After_I deletes U+0307 (tr: I + combining dot above lowercases to i).
assert.deepStrictEqual(hexes(caseMap("I\u0307", "tr", "lower")), ["0069"]);
// Lithuanian More_Above keeps the dot (I + acute lowercases to i + dot + acute).
assert.deepStrictEqual(hexes(caseMap("I\u0301", "lt", "lower")), ["0069", "0307", "0301"]);
assert.deepStrictEqual(hexes(caseMap("I\u0301", null, "lower")), ["0069", "0301"]);
// Greek final sigma.
assert.equal(caseMap("ΟΔΟΣ", null, "lower"), "οδος");
// Title: the first cased code point of each word is titlecased, the rest lowercased.
assert.equal(caseMap("3rd of MAY", null, "title"), "3Rd Of May");
assert.equal(caseMap("ΟΔΟΣ", null, "title"), "Οδος");
assert.equal(caseMap("ﬃle", null, "title"), "Ffile");
// Full case folding (C+F), and the Turkic T entries for tr/az.
assert.equal(caseMap("ß", null, "fold"), "ss");
assert.equal(caseMap("ẞ", null, "fold"), "ss");
assert.equal(caseMap("ﬁ", null, "fold"), "fi");
assert.equal(caseMap("I", null, "fold"), "i");
assert.equal(caseMap("I", "tr", "fold"), "ı");
assert.deepStrictEqual(hexes(caseMap("İ", null, "fold")), ["0069", "0307"]);
assert.equal(caseMap("İ", "tr", "fold"), "i");
// The locale's language subtag only: a region or script does not change
// the special-casing selection, underscore forms are accepted.
assert.equal(caseMap("i", "tr-TR", "upper"), "İ");
assert.equal(caseMap("i", "tr_CY", "upper"), "İ");
assert.equal(caseMap("i", "en-TR", "upper"), "I");
// The empty string needs no tables.
assert.equal(caseMap("", null, "upper"), "");

// An unknown kind throws RangeError (the reference's ArgumentError).
assert.throws(
  () => caseMap("a", null, "swap"),
  (err: unknown) =>
    err instanceof RangeError &&
    err.message === 'unknown case_map type "swap" (types: upper, lower, title, fold)',
);

// ---- the Context layer and the no-data law ---------------------------------

assert.ok(Context.caseMap.size > 0, "the parsed tables live in the Context layer");

clearCldrData();
assert.equal(Context.caseMap.size, 0, "the compiled tables are dropped with the data");
assert.equal(caseMap("", null, "upper"), "", "the empty string needs no tables");
assert.throws(() => caseMap("a", null, "upper"), CldrError);
assert.throws(() => caseMap("abc", "tr", "lower"), CldrError);

// A fresh source rebuilds the Context tables and case mapping works again.
attach();
assert.equal(caseMap("ß", null, "upper"), "SS");
assert.ok(Context.caseMap.size > 0);

console.log(
  `case_map oracle: ${replayed} cases match UCD 18.0.0 ` +
    `(tables 1525 upper / 1508 lower / 1529 title / 120 special / 1606 fold / 2 Turkic); ` +
    `Context tables dropped with the data`,
);
