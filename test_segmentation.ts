/**
 * Unicode text segmentation (rhoella/rhoella#442): the five surfaces —
 * graphemeBoundaries, wordBoundaries, sentenceBoundaries,
 * lineBreakOpportunities and segment — replayed against the 281-case
 * oracle generated from the Ruby reference (tools/segmentation_oracle.rb
 * → fixtures/segmentation-oracle.json, Unicode code point offsets over
 * the sealed CLDR 49.1 segmentation rules and the UCD 18.0.0 property
 * tables), plus the hand-checked contract cases: empty text, astral
 * text (UTF-16 → code point offset conversion), the locale override
 * ladder, the kind aliases, the unknown-kind error and the Context
 * layer (compiled rulesets dropped with the data).
 *
 *   node --experimental-strip-types --import tsx test_segmentation.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  CldrError,
  clearCldrData,
  graphemeBoundaries,
  lineBreakOpportunities,
  segment,
  sentenceBoundaries,
  useCldrData,
  wordBoundaries,
} from "./src/index.js";
import { Context } from "./src/context.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const attach = () =>
  useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

interface OracleCase {
  kind: string;
  locale: string | null;
  text: string;
  want: number[] | string[];
}

const oracle = JSON.parse(
  readFileSync(path.join(ROOT, "fixtures", "segmentation-oracle.json"), "utf-8"),
) as {
  cldr_release: string;
  unicode_version: string;
  generator: string;
  offset_unit: string;
  cases: OracleCase[];
};

assert.equal(oracle.offset_unit, "code_point");
assert.equal(oracle.cldr_release, "49.1.0");
assert.equal(oracle.unicode_version, "18.0.0");

const BOUNDARY: Record<string, (text: string, locale?: string | null) => number[]> = {
  grapheme: graphemeBoundaries,
  word: wordBoundaries,
  sentence: sentenceBoundaries,
  line: lineBreakOpportunities,
};

attach();

let total = 0;
for (const c of oracle.cases) {
  let got: number[] | string[];
  if (c.kind.endsWith("_segments")) {
    const kind = c.kind.slice(0, -"_segments".length);
    got = segment(c.text, kind, c.locale);
  } else {
    const fn = BOUNDARY[c.kind];
    assert.ok(fn, `oracle kind ${c.kind}`);
    got = fn(c.text, c.locale);
  }
  assert.deepStrictEqual(
    got,
    c.want,
    `${c.kind}${c.locale ? ` [${c.locale}]` : ""} ${JSON.stringify(c.text)}`,
  );
  total += 1;
}
assert.equal(total, oracle.cases.length);
assert.equal(total, 281);

// --- Hand-checked contract cases -------------------------------------------

// Empty text: the UAX #29 kinds return [0]; the UAX #14 line list is [].
assert.deepStrictEqual(graphemeBoundaries(""), [0]);
assert.deepStrictEqual(wordBoundaries(""), [0]);
assert.deepStrictEqual(sentenceBoundaries(""), [0]);
assert.deepStrictEqual(lineBreakOpportunities(""), []);
assert.deepStrictEqual(segment("", "grapheme"), []);

// Unicode 18.0.0 GB9c revision (rhoella-cldr 0.2.54, the baked grapheme
// rule 9.3 override): InCB=Linker InCB=Extend* × InCB=Consonant — no
// leading consonant required. ICU 78.3 (Unicode 17) still breaks these.
assert.deepStrictEqual(graphemeBoundaries("\u094D\u0915"), [0, 2]);
assert.deepStrictEqual(graphemeBoundaries("\u094D\u0301\u0915"), [0, 3]);
assert.deepStrictEqual(graphemeBoundaries("\u094D\u200D\u0915"), [0, 3]);

// Astral text: offsets are code points, so an emoji counts as one even
// though JS strings are UTF-16 (the family emoji is 11 UTF-16 units; 7
// code points: 4 emoji + 3 ZWJ).
const family = "👨‍👩‍👧‍👦";
assert.equal(family.length, 11, "the family emoji is 11 UTF-16 code units");
assert.deepStrictEqual(graphemeBoundaries(family), [0, 7]);
assert.deepStrictEqual(graphemeBoundaries(`${family}a`), [0, 7, 8]);
assert.deepStrictEqual(segment(`${family}a`, "grapheme"), [family, "a"]);
assert.deepStrictEqual(segment("héllo", "graphemes"), ["h", "é", "l", "l", "o"]);
assert.deepStrictEqual(segment("ab cd", "lines"), ["ab ", "cd"]);
assert.deepStrictEqual(segment("A. B.", "sentence"), ["A. ", "B."]);

// The kind aliases the reference accepts.
for (const alias of ["grapheme", "graphemes", "grapheme_cluster", "grapheme_clusters"]) {
  assert.deepStrictEqual(segment("ab", alias), ["a", "b"]);
}
for (const alias of ["word", "words"]) assert.deepStrictEqual(segment("a b", alias), ["a", " ", "b"]);
for (const alias of ["sentence", "sentences"]) {
  assert.deepStrictEqual(segment("A. B.", alias), ["A. ", "B."]);
}
for (const alias of ["line", "lines"]) assert.deepStrictEqual(segment("ab cd", alias), ["ab ", "cd"]);

// An unknown kind is the reference's ArgumentError (RangeError here).
assert.throws(() => segment("ab", "codepoint"), RangeError);
assert.throws(() => segment("ab", "codepoint"), /unknown segmentation kind/);

// The locale override ladder: the ja word rules collapse hiragana runs
// (the root chain splits per character); en-US-POSIX splits on the
// mid-number punctuation the root chain joins; zh-Hant-TW reaches the
// zh-Hant section through the ladder; the locale tag normalisation
// accepts underscores; a locale with no override inherits the root.
assert.deepStrictEqual(wordBoundaries("これはテストです"), [0, 1, 2, 3, 6, 7, 8]);
assert.deepStrictEqual(wordBoundaries("これはテストです", "ja"), [0, 3, 6, 8]);
assert.deepStrictEqual(wordBoundaries("これはテストです", "ja-JP"), [0, 3, 6, 8]);
assert.deepStrictEqual(wordBoundaries("foo.bar"), [0, 7]);
assert.deepStrictEqual(wordBoundaries("foo.bar", "en-US-POSIX"), [0, 3, 4, 7]);
assert.deepStrictEqual(lineBreakOpportunities("「引用」", "zh-Hant-TW"), [2, 4]);
assert.deepStrictEqual(
  lineBreakOpportunities("日本語のテキスト、カタカナ。", "ja_JP"),
  [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 14],
);
assert.deepStrictEqual(lineBreakOpportunities("「引用」", "zh-Hant-HK"), [2, 4]);
assert.deepStrictEqual(wordBoundaries("foo.bar", "xx"), [0, 7]);

// The Context layer: compiled rulesets live in Context.segmentation and
// are dropped with the data they were compiled from.
assert.ok(Context.segmentation.size > 0, "compiled rulesets are in the Context layer");
attach();
assert.equal(Context.segmentation.size, 0, "Context.segmentation is cleared with the data");
assert.deepStrictEqual(graphemeBoundaries("ab"), [0, 1, 2]);
assert.ok(Context.segmentation.size > 0);

// No data attached: the named CldrError, never a silent fallback.
clearCldrData();
assert.throws(() => graphemeBoundaries("ab"), CldrError);
assert.throws(() => lineBreakOpportunities("ab"), CldrError);
assert.throws(() => segment("ab", "word"), CldrError);
attach();

console.log(
  `rhoella typescript segmentation: ${total} oracle cases green ` +
    `(grapheme/word/sentence/line boundaries + segment; code point offsets)`,
);
