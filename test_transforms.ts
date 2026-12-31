/**
 * CLDR transforms (rhoella/rhoella#445): the three surfaces —
 * transforms, transformLookup and transliterate — replayed against the
 * oracle generated from the Ruby reference (tools/transforms_oracle.rb
 * → fixtures/transforms-oracle.json over the sealed CLDR 49 transform
 * rules and the UCD 18.0.0 property tables): the 137 transliterate
 * cases, the 20 lookups, the 285-id supported list and the 4 error
 * cases; every other catalogue id marked unsupported raises
 * UnsupportedTransformError too. Plus the hand-checked contract cases:
 * the catalogue shape and order, the predefined operations, the error
 * classes and the Context layer (compiled rule sets dropped with the
 * data).
 *
 *   node --experimental-strip-types --import tsx test_transforms.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  Cldr,
  TransformsError,
  UnknownTransformError,
  UnsupportedTransformError,
  clearCldrData,
  transformLookup,
  transforms,
  transliterate,
  useCldrData,
} from "./src/index.js";
import type { TransformLookupResult } from "./src/index.js";
import { Context } from "./src/context.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const attach = () =>
  useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

interface LookupCase {
  id: string;
  want: TransformLookupResult | null;
}

interface TextCase {
  id: string;
  text: string;
  want: string;
}

interface ErrorCase {
  id: string;
  error: string;
}

const oracle = JSON.parse(
  readFileSync(path.join(ROOT, "fixtures", "transforms-oracle.json"), "utf-8"),
) as {
  cldr_release: string;
  unicode_version: string;
  supported: string[];
  lookups: LookupCase[];
  cases: TextCase[];
  errors: ErrorCase[];
};

assert.equal(oracle.cldr_release, "49.1.0");
assert.equal(oracle.unicode_version, "18.0.0");
assert.equal(oracle.cases.length, 137);
assert.equal(oracle.lookups.length, 20);
assert.equal(oracle.supported.length, 285);
assert.equal(oracle.errors.length, 4);

attach();
assert.equal(Cldr.release(), oracle.cldr_release);
assert.equal((Cldr.unicodeProperties() as { unicode_version: string }).unicode_version, oracle.unicode_version);

// ---- the lookup oracle -----------------------------------------------------

for (const l of oracle.lookups) {
  assert.deepStrictEqual(transformLookup(l.id), l.want, `lookup ${l.id}`);
}

// ---- the transliterate oracle ----------------------------------------------

for (const c of oracle.cases) {
  assert.equal(transliterate(c.text, c.id), c.want, `${c.id} ${JSON.stringify(c.text)}`);
}

// ---- the catalogue and the supported scope ---------------------------------

const catalogue = transforms();
assert.equal(catalogue.length, 380);
const ids = catalogue.map((t) => t.id);
assert.deepStrictEqual(ids, [...ids].sort(), "the catalogue is sorted by id");
assert.equal(new Set(ids).size, 380, "one record per transform id");
const supportedIds = catalogue.filter((t) => t.supported).map((t) => t.id).sort();
assert.deepStrictEqual(supportedIds, oracle.supported, "the supported flag matches the oracle list");

// The record shape: metadata plus the supported flag.
const cyr = catalogue.find((t) => t.id === "Cyrillic-Latin");
assert.ok(cyr);
assert.deepStrictEqual(Object.keys(cyr), [
  "id",
  "aliases",
  "backward_aliases",
  "source",
  "target",
  "direction",
  "visibility",
  "variant",
  "draft",
  "supported",
]);
assert.equal(cyr.direction, "both");
assert.equal(cyr.supported, true);
assert.ok(cyr.aliases.includes("Cyrillic-Latin"));

// An id the catalogue marks unsupported (either direction fails to
// compile): transliterate on it either raises UnsupportedTransformError
// or — when only the other direction fails — renders its forward
// direction; never another error.
let unsupportedThrown = 0;
for (const rec of catalogue) {
  if (rec.supported) continue;
  try {
    assert.equal(typeof transliterate("x", rec.id), "string");
  } catch (err) {
    assert.ok(
      err instanceof UnsupportedTransformError && err.name === "UnsupportedTransformError",
      `unsupported ${rec.id}: ${String(err)}`,
    );
    unsupportedThrown += 1;
  }
}
assert.ok(unsupportedThrown > 0, "some unsupported ids raise UnsupportedTransformError");

// ---- the error oracle ------------------------------------------------------

const ERROR_CLASSES: Record<string, new (...args: never[]) => Error> = {
  UnknownTransformError,
  UnsupportedTransformError,
};
for (const e of oracle.errors) {
  assert.throws(
    () => transliterate("x", e.id),
    (err: unknown) => {
      const cls = ERROR_CLASSES[e.error];
      assert.ok(err instanceof cls, `${e.id}: expected ${e.error}, got ${String(err)}`);
      assert.ok(err instanceof TransformsError);
      return true;
    },
    `error ${e.id}`,
  );
}

// ---- hand-checked contract cases ------------------------------------------

// Lookup aliases: case-insensitive, script short names, the Any- prefix,
// the predefined operations, unknown id null.
assert.deepStrictEqual(transformLookup("CYRILLIC-LATIN"), {
  transform: "Cyrillic-Latin",
  direction: "forward",
  supported: true,
});
assert.deepStrictEqual(transformLookup("Hani-Latn"), {
  transform: "Han-Latin",
  direction: "forward",
  supported: true,
});
assert.deepStrictEqual(transformLookup("Any-Upper"), {
  transform: "Upper",
  direction: "forward",
  supported: true,
});
assert.deepStrictEqual(transformLookup("Title"), {
  transform: "Title",
  direction: "forward",
  supported: true,
});
assert.deepStrictEqual(transformLookup("Any-Title"), {
  transform: "Title",
  direction: "forward",
  supported: true,
});
assert.equal(transformLookup(""), null);
assert.equal(transformLookup("No-Such-Transform"), null);

// Predefined operations.
assert.equal(transliterate("e\u0301", "NFC"), "é");
assert.equal(transliterate("é", "NFD"), "e\u0301");
assert.equal(transliterate("Hello World", "Any-Lower"), "hello world");
assert.equal(transliterate("hello world", "Any-Upper"), "HELLO WORLD");
assert.equal(transliterate("abc", "Null"), "abc");
assert.equal(transliterate("abc", "Remove"), "");
assert.equal(transliterate("ＡＢＣ", "Fullwidth-Halfwidth"), "ABC");
assert.equal(transliterate("ABC", "Halfwidth-Fullwidth"), "ＡＢＣ");
assert.equal(transliterate("ｶﾞ", "Halfwidth-Fullwidth"), "ガ");
assert.equal(transliterate("ガ", "Fullwidth-Halfwidth"), "ｶﾞ");

// Any-Title / Title (ICU TitlecaseTransliterator): the first cased
// letter of each word titlecased, the rest lowercased; case-ignorable
// characters keep the mode; full titlecase mappings (ǆ → ǅ).
assert.equal(transliterate("hello world. can't stop", "Any-Title"), "Hello World. Can't Stop");
assert.equal(transliterate("ǆungla", "Title"), "ǅungla");
assert.equal(
  transliterate("hello WORLD, it's a ß-test ǆungla", "Any-Title"),
  "Hello World, It's A Ss-Test ǅungla",
);
assert.equal(transliterate("ijsselmeer en ijsland", "nl-t-d0-title"), "IJsselmeer En IJsland");
assert.equal(transliterate("het IJsselmeer", "nl-t-d0-title"), "Het IJsselmeer");

// UnicodeSet string elements ({abc}) in sets and keys.
assert.equal(transliterate("ԵՎ", "Armenian-Latin/BGN"), "YEV");
assert.equal(transliterate("Եվ", "Armenian-Latin/BGN"), "Yev");
assert.equal(transliterate("Հայաստան", "Armenian-Latin/BGN"), "Hayastan");
assert.equal(transliterate("ሁለቱም", "am-fonipa-t-am"), "hu.lə.tu.mɨ");
assert.equal(transliterate("i", "cy-fonipa-t-cy"), "ˈiː");
assert.equal(transliterate("zhōng guó", "und-pinyin-t-d0-npinyin"), "zhong1 guo2");

// The key matches the end-of-text aether (rhoella/rhoella#479, ICU
// behavior): the negated $BOUNDARY set ([^[:L:][:M:][:N:]]) contains
// the aether at the end of the text, so the fa-fonipa-t-fa key (alef +
// tanwin + one boundary element) matches at the end of the text.
assert.equal(transliterate("اً", "fa-fonipa-t-fa"), "æn");
assert.equal(transliterate("بَعْداً", "fa-fonipa-t-fa"), "bæʔdæn");

// The CLDR rule escapes: \xHH, quoted backslashes, the width inverse,
// Title chains.
assert.equal(transliterate("ኢትዮጵያ", "Ethiopic-Latin/ES3842"), "ityopya");
assert.equal(transliterate("፨ ፠ ፧", "Ethiopic-Latin/ES3842"), "# + ?");
assert.equal(transliterate("ＴＥＳＴ ﹨ ﹩", "und-t-und-latn-d0-ascii"), "TEST \\ $");
assert.equal(transliterate("φ ꞎ", "IPA-XSampa"), "p\\ K`");
assert.equal(transliterate("zhong guo.", "Spacedhan-Han"), "ｚｈｏｎｇ　ｇｕｏ．");

// Unknown id: UnknownTransformError naming the id.
assert.throws(
  () => transliterate("x", "No-Such-Transform"),
  (err: unknown) =>
    err instanceof UnknownTransformError && /No-Such-Transform/.test((err as Error).message),
);

// The sealed accessor is wired.
assert.equal(typeof Cldr.transforms(), "object");

// Context layer: the compiled rule sets and caches die with the data.
assert.ok(Context.transforms.size > 0, "compiled transforms live in Context");
attach();
assert.equal(Context.transforms.size, 0, "the compiled transforms are cleared with the data");
assert.equal(transliterate("Привет", "Cyrillic-Latin"), "Privet");
assert.ok(Context.transforms.size > 0);
clearCldrData();
assert.throws(() => transliterate("x", "Cyrillic-Latin"), /no CLDR data/i);
assert.throws(() => transformLookup("Cyrillic-Latin"), /no CLDR data/i);
attach();

console.log(
  "transforms: 137 cases + 20 lookups + 285 supported ids + 4 errors + contract checks passed",
);
