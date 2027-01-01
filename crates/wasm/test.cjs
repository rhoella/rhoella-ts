// The rhoella-wasm node smoke (rhoella/rhoella#266): the Rust core
// compiled to WebAssembly formats FTL through the same Bundle contract
// as the native bindings.
"use strict";
const assert = require("node:assert/strict");
const {
  WasmBundle,
  mf2_format,
  mf2_format_with,
  mf2_format_parts,
  set_cldr_manifest,
  add_cldr_artifact,
  plural_category,
  plural_rules,
  number_symbols,
  number_format,
  list,
  number_patterns,
  verify,
  locales,
  release,
} = require("./pkg/rhoella_wasm.js");

const bundle = new WasmBundle("en-US");
bundle.add_resource(`
hello = Hello, { $name }!
hello-attr = Base
  .short = Hi
items-kind = { $kind ->
    [letter] A letter
   *[other] Other kind
}
-with = with
uses-term = { -with } care
`);

assert.equal(bundle.has_message("hello"), true);
assert.equal(bundle.has_message("nope"), false);
assert.equal(bundle.format("hello", null, { name: "rhoella" }), "Hello, rhoella!");
assert.equal(bundle.format("hello-attr", null, null), "Base");
assert.equal(bundle.format("hello-attr", "short", null), "Hi");
assert.equal(bundle.format("items-kind", null, { kind: "letter" }), "A letter");
assert.equal(bundle.format("items-kind", null, { kind: "zzz" }), "Other kind");
assert.equal(bundle.format("uses-term", null, null), "with care");
assert.equal(bundle.errors().length, 0);

// The catalog inventory (rhoella/rhoella#296 #32): message_ids lists every
// accepted entry in first-seen order — terms keep their leading '-' — and
// message_attributes gives a message's sorted attribute names.
assert.deepEqual(bundle.message_ids(), ["hello", "hello-attr", "items-kind", "-with", "uses-term"]);
assert.deepEqual(bundle.message_attributes("hello-attr"), ["short"]);
assert.deepEqual(bundle.message_attributes("hello"), []);
assert.deepEqual(bundle.message_attributes("absent"), []);

const junk = new WasmBundle();
junk.add_resource("ok = fine\njunk line here\n");
assert.equal(junk.has_message("ok"), true);
assert.deepEqual(junk.message_ids(), ["ok"]);
const errors = junk.errors();
assert.equal(errors.length, 1);
assert.equal(errors[0].type, "Parser");
assert.match(errors[0].desc, /junk line/);

assert.throws(() => bundle.format("absent", null, null), /unknown message/);

// MessageFormat 2 — the full specification (rhoella/rhoella#405): the
// same wasm module exports mf2_format (the Default Bidi Strategy: every
// string result is FSI…PDI-marked in an LTR message), mf2_format_with
// (the text plus the recoverable errors) and mf2_format_parts (the
// structured parts). Params values are strings, numbers or booleans.
// The host has no filesystem: :number formats through the engine's
// built-in fallback symbols until the CLDR seam below supplies the
// sealed package.
assert.equal(mf2_format("hello {$place}", { place: "world" }, "en-US"), "hello \u2068world\u2069");
assert.equal(mf2_format("{0.1}", undefined, "en-US"), "\u20680.1\u2069");
assert.equal(mf2_format("{-4.2}", null, "en-US"), "\u2068-4.2\u2069");
assert.equal(mf2_format("{42 :string}", {}, "en-US"), "\u206842\u2069");
assert.equal(mf2_format("a {$a} b {|c|} d", { a: "A" }, "en-US"), "a \u2068A\u2069 b \u2068c\u2069 d");
assert.equal(mf2_format(".local $a = {|bar|} {{bar {$a}}}", {}, "en-US"), "bar \u2068bar\u2069");
assert.equal(mf2_format("{$x}", {}, "en-US"), "\u2068{$x}\u2069");
assert.equal(mf2_format("{|abc| :number}", {}, "en-US"), "\u2068{|abc|}\u2069");
assert.equal(mf2_format("{4.2 :number}", {}, "en-US"), "4.2");
assert.equal(mf2_format("{#b}bold{/b}", {}, "en-US"), "bold");
assert.equal(mf2_format_with("hello {$place}", { place: "world" }, "en-US", "none").text, "hello world");
const mf2Errors = mf2_format_with("{$missing} {42 :nope}", {}, "en-US");
assert.equal(mf2Errors.text, "\u2068{$missing}\u2069 \u2068{|42|}\u2069");
assert.deepEqual(mf2Errors.errors.map((e) => e.type), ["unresolved-variable", "unknown-function"]);
const mf2Parts = mf2_format_parts("hello {$place} {42 :integer}", { place: "world" }, "en-US", "none");
assert.deepEqual(mf2Parts.parts.map((p) => p.type), ["text", "string", "text", "number"]);
assert.equal(mf2Parts.parts[1].value, "world");
assert.deepEqual(mf2Parts.errors, []);
assert.throws(() => mf2_format("hello {", {}, "en-US"), /ParseError.*expected a literal or a variable/i);
assert.throws(() => mf2_format(".local $x = {1} .local $x = {2} {{}}", {}, "en-US"), /DataModelError.*duplicate-declaration/);

// The CLDR seam (rhoella/rhoella#266): the host supplies the sealed
// package from strings — the manifest text, then each artifact by its
// manifest path. Reads stay seal-verified.
const crypto = require("node:crypto");
const seal = (text) => crypto.createHash("sha256").update(text).digest("hex");
const cldrArtifacts = {
  "plural-rules.json": JSON.stringify({
    cardinal: { en: { one: "i = 1 and v = 0", other: "" } },
  }),
  "list-patterns.json": JSON.stringify({
    locales: {
      en: {
        types: {
          standard: { "2": "{0} and {1}", start: "{0}, {1}", middle: "{0}, {1}", end: "{0}, and {1}" },
        },
      },
    },
  }),
  "number-symbols.json": JSON.stringify({
    locales: {
      en: {
        locale: "en",
        symbols: { decimal: ".", group: ",", minusSign: "-" },
        minimum_grouping_digits: "1",
        decimal_pattern: "#,##0.###",
      },
    },
  }),
};
const seals = {};
for (const [path, text] of Object.entries(cldrArtifacts)) seals[path] = { sha256: seal(text) };
set_cldr_manifest(JSON.stringify({ cldr_release: "0.0-test", locales: ["en"], artifacts: seals }));
for (const [path, text] of Object.entries(cldrArtifacts)) add_cldr_artifact(path, text);

// With the package attached: MF2 :number formats through the CLDR symbols,
assert.equal(mf2_format("{1234.5 :number}", {}, "en"), "1,234.5");
// the plural rules drive .match selection (the annotation rides the
// .input declaration; .match takes bare variable selectors),
assert.equal(mf2_format(".input {$n :number} .match $n one {{one item}} * {{many items}}", { n: 1 }, "en"), "one item");
assert.equal(mf2_format(".input {$n :number} .match $n one {{one item}} * {{many items}}", { n: 2 }, "en"), "many items");
// and the Fluent numeric plural select takes the CLDR category.
const pluralBundle = new WasmBundle("en");
pluralBundle.add_resource("n = { $count ->\n    [one] one item\n   *[other] many items\n}\n");
assert.equal(pluralBundle.format("n", null, { count: "1" }), "one item");
assert.equal(pluralBundle.format("n", null, { count: "2" }), "many items");
pluralBundle.free();

// The CLDR locale surface over the text seam (rhoella/rhoella-ts#109):
// the same attached package drives the exported CLDR functions.
assert.equal(plural_category("1", "en", "cardinal"), "one");
assert.equal(plural_category("1", "en"), "one");
assert.equal(plural_category("2", "en", "cardinal"), "other");
assert.deepEqual(plural_rules("en"), { one: "i = 1 and v = 0", other: "" });
assert.equal(plural_rules("zz"), null);
assert.deepEqual(number_symbols("en").symbols, { decimal: ".", group: ",", minusSign: "-" });
assert.deepEqual(number_format("en"), {
  locale: "en",
  symbols: { decimal: ".", group: ",", minusSign: "-" },
  minimum_grouping_digits: 1,
  patterns: { decimal: "#,##0.###", percent: null, currency: null },
  grouping: { primary: 3, secondary: null },
});
assert.equal(number_symbols("zz"), null);
assert.equal(list(["a", "b"], "en"), "a and b");
assert.equal(list(["a", "b", "c"], "en"), "a, b, and c");
assert.equal(verify(), true);
assert.equal(locales().length, 1);
assert.equal(release(), "0.0-test");
assert.throws(() => number_patterns("en"), /CldrError.*not in the package manifest/);

// A tampered artifact is refused by the seal: the read fails and the
// number function falls back to the engine's built-in defaults (not the
// tampered text, which would drop the grouping).
add_cldr_artifact("number-symbols.json", "{}");
assert.equal(mf2_format("{1234.5 :number}", {}, "en"), "1,234.5");

// The segmentation, transforms and unit-conversion surfaces
// (rhoella/rhoella#442, #445) over the attached package: the artifacts
// are the committed CLDR fixture's (fixtures/cldr) — a fresh manifest
// lists just these five, attached through the same text seam.
const fs = require("node:fs");
const path = require("node:path");
const fixtures = path.join(__dirname, "..", "..", "fixtures", "cldr");
const newArtifacts = [
  "segmentation-rules.json",
  "unicode-properties.json",
  "transforms.json",
  "unit-conversion.json",
  "unit-preferences.json",
  "casing.json",
  "script-metadata.json",
  "territory-info.json",
  "primary-zones.json",
  "calendar-data.json",
  "code-mappings.json",
  "language-groups.json",
  "plural-rules.json",
];
const newTexts = {};
const newSeals = {};
for (const artifact of newArtifacts) {
  const text = fs.readFileSync(path.join(fixtures, artifact), "utf8");
  newTexts[artifact] = text;
  newSeals[artifact] = { sha256: seal(text) };
}
set_cldr_manifest(
  JSON.stringify({ cldr_release: "49.1.0", locales: ["en"], artifacts: newSeals }),
);
for (const artifact of newArtifacts) add_cldr_artifact(artifact, newTexts[artifact]);
assert.equal(verify(), true);

const {
  grapheme_boundaries,
  word_boundaries,
  sentence_boundaries,
  line_break_opportunities,
  segment,
  transforms,
  transform_lookup,
  transliterate,
  convert_unit,
  convert_unit_to_parts,
  convert_unit_to_preferred,
  unit_quantity,
  case_map,
  qa_catalog,
  diff_catalog,
  pseudo_localize,
  script_metadata,
  territory_info,
  primary_zone,
  calendar_data,
  code_mappings,
  language_group,
  language_groups,
} = require("./pkg/rhoella_wasm.js");

// UAX #29 / UAX #14 boundaries: Unicode code point offsets.
assert.deepEqual(grapheme_boundaries("a👍🏽b"), [0, 1, 3, 4]);
assert.deepEqual(grapheme_boundaries("👨‍👩‍👧‍👦"), [0, 7]);
assert.deepEqual(grapheme_boundaries("क्षत्रिय"), [0, 3, 7, 8]);
assert.deepEqual(grapheme_boundaries("क्\u200Dष"), [0, 4]);
assert.deepEqual(grapheme_boundaries("हिन्दी"), [0, 2, 6]);
assert.deepEqual(grapheme_boundaries(""), [0]);
assert.deepEqual(word_boundaries("Hello, world!"), [0, 5, 6, 7, 12, 13]);
assert.deepEqual(sentence_boundaries("Hello world. Bye!"), [0, 13, 17]);
assert.deepEqual(line_break_opportunities("Hello world"), [6, 11]);
assert.deepEqual(line_break_opportunities("日本語のテキスト", "ja"), [1, 2, 3, 4, 5, 6, 7, 8]);
assert.deepEqual(line_break_opportunities(""), []);
assert.deepEqual(segment("Hello, world! It's 3.14.", "word"), [
  "Hello", ",", " ", "world", "!", " ", "It's", " ", "3.14", ".",
]);
assert.deepEqual(segment("a👍🏽b", "grapheme"), ["a", "👍🏽", "b"]);
assert.deepEqual(segment("Hello world", "line"), ["Hello ", "world"]);
assert.throws(() => segment("x", "nope"), /CldrError/);

// Transforms: the 380-transform catalogue (285 supported), the alias
// lookup and the rule engine.
const catalogue = transforms();
assert.equal(catalogue.length, 380);
assert.equal(catalogue.filter((t) => t.supported).length, 285);
assert.equal(catalogue[0].id, "Amharic-Amharic/Geminate");
assert.deepEqual(
  transform_lookup("Cyrillic-Latin"),
  { transform: "Cyrillic-Latin", direction: "forward", supported: true },
);
assert.deepEqual(transform_lookup("Title"), { transform: "Title", direction: "forward", supported: true });
assert.equal(transform_lookup("Nope-Unknown"), null);
assert.equal(transliterate("Привет мир", "Cyrillic-Latin"), "Privet mir");
assert.equal(transliterate("ひらがな", "Hiragana-Latin"), "hiragana");
assert.equal(transliterate("hello world", "Any-Title"), "Hello World");
assert.equal(transliterate("e\u0301", "NFC"), "é");
assert.throws(() => transliterate("a", "Nope"), /UnknownTransformError/);
assert.throws(() => transliterate("a", "Thai-Latin"), /UnsupportedTransformError/);

// Unit conversion: the exact decimal conversion, the mixed chains, the
// territory preferences and the quantity lookup.
assert.equal(convert_unit("1", "kilometer", "meter"), "1000");
assert.equal(convert_unit("0", "celsius", "fahrenheit"), "32");
assert.equal(convert_unit("100", "celsius", "fahrenheit"), "212");
assert.deepEqual(convert_unit_to_parts("1.88", "meter", "foot-and-inch"), [
  { unit: "foot", value: "6" },
  { unit: "inch", value: "2.01574803149606" },
]);
assert.deepEqual(convert_unit_to_parts("70", "inch", ["foot", "inch"]), [
  { unit: "foot", value: "5" },
  { unit: "inch", value: "10" },
]);
assert.deepEqual(convert_unit_to_preferred("5", "kilometer", "en-US", "default"), {
  unit: "mile",
  parts: [{ unit: "mile", value: "3.10685596118667" }],
});
assert.deepEqual(convert_unit_to_preferred("180", "centimeter", "en-US", "person-height"), {
  unit: "foot-and-inch",
  parts: [
    { unit: "foot", value: "5" },
    { unit: "inch", value: "10.8661417322835" },
  ],
});
assert.equal(unit_quantity("kilometer"), "length");
assert.equal(unit_quantity("nope"), null);
assert.throws(() => convert_unit("1", "meter", "second"), /IncompatibleUnitsError/);
assert.throws(() => convert_unit("1", "nope", "meter"), /UnknownUnitError/);

// Case mapping (rhoella/rhoella#496): Unicode 18.0.0 upper / lower /
// title / fold over the attached casing.json + unicode-properties.json;
// the language subtag selects the tr/az/lt SpecialCasing entries.
assert.equal(case_map("ß", null, "upper"), "SS");
assert.equal(case_map("ß", null, "fold"), "ss");
assert.equal(case_map("İ", null, "lower"), "i\u0307");
assert.equal(case_map("i", "tr", "upper"), "İ");
assert.equal(case_map("I", "tr", "lower"), "ı");
assert.equal(case_map("I", "az", "lower"), "ı");
assert.equal(case_map("ǆ", null, "title"), "ǅ");
assert.equal(case_map("ǆ", null, "upper"), "Ǆ");
assert.equal(case_map("ΟΔΟΣ", null, "lower"), "οδος");
assert.equal(case_map("3rd of MAY", null, "title"), "3Rd Of May");
assert.equal(case_map("", null, "upper"), "");
assert.throws(() => case_map("a", null, "swap"), /ArgumentError/);

// Catalog QA / diff / pseudo-localization (rhoella/rhoella#497): the
// findings and changes arrays (the TypeScript lane's shapes).
assert.deepEqual(
  qa_catalog("greet = Hello { $name }\n", "greet = Salut\n", "en", "fr"),
  [{ code: "missing-variable", entry: "greet", attribute: null, detail: "name", side: null }],
);
assert.deepEqual(qa_catalog("a = Hello\n", "a = Bonjour\n", "en", "fr"), []);
assert.deepEqual(qa_catalog("a = A\n", "a = A\n", "en", "fr"), [
  { code: "identical-to-source", entry: "a", attribute: null, detail: "", side: null },
]);
const pluralTarget = "items = { NUMBER($n) ->\n    [one] One\n   *[other] Many\n}\n";
assert.deepEqual(qa_catalog("", pluralTarget, "en", "pl"), [
  { code: "extra-message", entry: "items", attribute: null, detail: "", side: null },
  { code: "missing-plural-arm", entry: "items", attribute: null, detail: "few", side: null },
  { code: "missing-plural-arm", entry: "items", attribute: null, detail: "many", side: null },
]);
assert.deepEqual(diff_catalog("a = One\nb = Two\n", "a = Un\nc = Trois\n"), [
  { code: "changed-value", entry: "a", attribute: null, detail: "" },
  { code: "removed", entry: "b", attribute: null, detail: "" },
  { code: "added", entry: "c", attribute: null, detail: "" },
]);
assert.equal(pseudo_localize("Hello, world!"), "Ĥéļļó, ŵóŕļď!");

// The CLDR supplementary register (rhoella/rhoella#498): the six
// sealed supplemental artifacts; null for an unknown code.
assert.equal(script_metadata("Latn").rank, 2);
assert.equal(script_metadata("Latn").rtl, "NO");
assert.equal(script_metadata("Arab").rtl, "YES");
assert.equal(script_metadata("Xxxx"), null);
assert.equal(territory_info("DE").population, 84119100);
assert.deepEqual(territory_info("ZZ").languages, {});
assert.equal(primary_zone("DE"), "Europe/Berlin");
assert.equal(primary_zone("US"), null);
assert.equal(calendar_data("gregorian").calendar_system, "solar");
assert.deepEqual(calendar_data("japanese").inherit_eras, { calendar: "gregorian" });
assert.deepEqual(code_mappings("AD"), { alpha3: "AND", fips10: "AN", numeric: "020" });
assert.equal(code_mappings("NOPE"), null);
assert.ok(language_group("gem").includes("gmw"));
assert.deepEqual(language_groups("en"), ["gmw"]);
assert.equal(language_groups("zzz"), null);

// A fresh empty manifest: the segmentation read is a loud CldrError
// (the artifacts are absent from the attached package).
set_cldr_manifest(JSON.stringify({ cldr_release: "49.1.0", locales: ["en"], artifacts: {} }));
assert.throws(() => grapheme_boundaries("ab"), /CldrError/);
assert.throws(() => case_map("a", null, "upper"), /CldrError/);
assert.throws(() => script_metadata("Latn"), /CldrError/);
assert.throws(() => qa_catalog("", pluralTarget, "en", "pl"), /CldrError/);

console.log("test wasm: ok");
