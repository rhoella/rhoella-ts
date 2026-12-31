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

console.log("test wasm: ok");
