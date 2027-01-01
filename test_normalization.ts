/**
 * Unicode normalization (rhoella/rhoella#470): NFC/NFD/NFKC/NFKD over
 * the baked UCD 18.0.0 tables (the generated canonical NFD/ccc tables
 * in src/normalization_data.ts + the sealed normalization.json
 * artifact's compatibility decompositions and composition exclusions),
 * replayed against the oracle generated from the Ruby reference
 * (tools/normalization_oracle.rb → fixtures/normalization-oracle.json:
 * 1,259 cases × 4 operations), plus the hand-checked contract cases,
 * the table provenance counts and the no-data law (NFD needs no
 * package; NFC/NFKC/NFKD raise CldrError when the package is absent).
 *
 *   node --experimental-strip-types --import tsx test_normalization.ts
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { Cldr, CldrError, clearCldrData, transliterate, useCldrData } from "./src/index.js";
import {
  canonicalDecompositions,
  combiningClasses,
  normalizeCodePoints,
} from "./src/normalization.js";
import { Context } from "./src/context.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const attach = () =>
  useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

interface OracleCase {
  input: number[];
  nfc: number[];
  nfd: number[];
  nfkc: number[];
  nfkd: number[];
}

const rawOracle = readFileSync(path.join(ROOT, "fixtures", "normalization-oracle.json"));
const oracle = JSON.parse(rawOracle.toString("utf-8")) as {
  generator: string;
  unicode_version: string;
  cldr_release: string;
  source: { name: string; sha256: string; sample: string };
  cases: OracleCase[];
};

// The oracle fixture is the published artifact (rhoella/rhoella#490):
// 1,259 cases, UCD 18.0.0, sha256 28d98401….
assert.equal(
  createHash("sha256").update(rawOracle).digest("hex"),
  "28d984019d1d050e3e80b741464008a4546fc95011278cd1ee79860c1f95df5b",
  "fixtures/normalization-oracle.json digest",
);
assert.equal(oracle.unicode_version, "18.0.0");
assert.equal(oracle.cldr_release, "49.1.0");
assert.equal(oracle.cases.length, 1259);

attach();
assert.equal(Cldr.release(), oracle.cldr_release);
const artifact = Cldr.normalization() as {
  unicode_version: string;
  compatibility_decompositions: Record<string, string[]>;
  composition_exclusions: string[];
};
assert.equal(artifact.unicode_version, "18.0.0");

// ---- the baked tables ------------------------------------------------------

assert.equal(canonicalDecompositions().size, 2081, "canonical NFD decompositions");
assert.equal(combiningClasses().size, 1002, "nonzero combining classes");
assert.equal(Object.keys(artifact.compatibility_decompositions).length, 3901);
assert.equal(artifact.composition_exclusions.length, 1120);

// ---- the oracle replay (1,259 cases × 4 operations) -----------------------

const OPS = ["nfc", "nfd", "nfkc", "nfkd"] as const;
const IDS = { nfc: "NFC", nfd: "NFD", nfkc: "NFKC", nfkd: "NFKD" } as const;
const fromCodePoints = (cps: number[]) => String.fromCodePoint(...cps);
const codePoints = (s: string) => Array.from(s, (c) => c.codePointAt(0) as number);

let replayed = 0;
for (const c of oracle.cases) {
  const text = fromCodePoints(c.input);
  for (const op of OPS) {
    assert.deepStrictEqual(
      normalizeCodePoints(op, c.input),
      c[op],
      `${op} ${JSON.stringify(c.input)}`,
    );
    // End to end through the predefined transform surface.
    assert.deepStrictEqual(
      codePoints(transliterate(text, IDS[op])),
      c[op],
      `transliterate ${IDS[op]} ${JSON.stringify(c.input)}`,
    );
    replayed += 1;
  }
}

// ---- hand-checked contract cases ------------------------------------------

const nfkc = (s: string) => transliterate(s, "NFKC");
const nfkd = (s: string) => transliterate(s, "NFKD");
const nfc = (s: string) => transliterate(s, "NFC");
const nfd = (s: string) => transliterate(s, "NFD");
const hexes = (s: string) => codePoints(s).map((c) => c.toString(16).toUpperCase().padStart(4, "0"));

assert.equal(nfkc("\uFB01"), "fi");
assert.equal(nfkc("\uFF21\uFF22"), "AB");
assert.equal(nfkc("\u00A8"), " \u0308");
assert.equal(nfkc("\u2460"), "1");
assert.equal(nfkc("\u3378"), "dm2");
assert.equal(nfkc("\u01C4"), "D\u017D");
// UCD 18.0.0 compatibility points (absent from the platform normalizers).
assert.equal(nfkc("\u0558"), "\u0567");
assert.equal(nfkc("\u209D"), "w");
assert.deepStrictEqual(hexes(nfkd("\u01C4")), ["0044", "005A", "030C"]);
// NFKD expands compatibility targets recursively into canonical targets.
assert.deepStrictEqual(hexes(nfkd("\u0385")), ["0020", "0308", "0301"]);
assert.deepStrictEqual(hexes(nfd("\u00C5")), ["0041", "030A"]);
// U+212B ANGSTROM SIGN is a Full_Composition_Exclusion: both U+212B and
// A + ring-decomposed compose to U+00C5, never back to U+212B.
assert.equal(nfc("\u212B"), "\u00C5");
assert.equal(nfc("A\u030A"), "\u00C5");
// U+0958 is Full_Composition_Exclusion: NFC decomposes and never recomposes.
assert.equal(nfc("\u0958"), "\u0915\u093C");
assert.equal(nfkc("\u0958"), "\u0915\u093C");
// Hangul composes/decomposes algorithmically.
assert.equal(nfc("\uAC01"), "\uAC01");
assert.deepStrictEqual(hexes(nfd("\uAC01")), ["1100", "1161", "11A8"]);
// The 34 combining classes added in the UCD 18.0.0 table reorder correctly.
assert.deepStrictEqual(
  hexes(nfd("a\u05B1\u05B0\u094D\u05C8b")),
  ["0061", "094D", "05B0", "05C8", "05B1", "0062"],
);
// NFD does not apply compatibility decompositions.
assert.deepStrictEqual(hexes(nfd("\uFB01")), ["FB01"]);

// ---- the no-data law (the reference's): NFD needs no package,
// NFC/NFKC/NFKD read normalization.json from the sealed package ------------

clearCldrData();
assert.equal(Context.transforms.size, 0, "Context dropped with the data");
assert.deepStrictEqual(normalizeCodePoints("nfd", [0x00e9]), [0x65, 0x301]);
assert.equal(nfd("e\u0301"), "e\u0301");
assert.throws(() => nfc("e\u0301"), CldrError);
assert.throws(() => nfkc("\uFB01"), CldrError);
assert.throws(() => nfkd("\uFB01"), CldrError);

// A fresh source resets the Context memos and normalization works again.
attach();
assert.equal(nfkc("\uFB01"), "fi");
assert.equal(nfc("A\u030A"), "\u00C5");

console.log(
  `normalization oracle: ${replayed} checks (${oracle.cases.length} cases × 4 ops) match UCD 18.0.0; ` +
    `tables 2081 NFD / 1002 ccc / 3901 compat / 1120 exclusions; no-data law holds`,
);
