// The rhoella-wasm web-target smoke: the browser build (wasm-pack
// --target web) initialised from the wasm bytes under Node — the same
// module the npm package ships. Covers Fluent (WasmBundle) and
// MessageFormat 2 (mf2_format).
"use strict";
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

(async () => {
  const dir = process.argv[2] || path.join(__dirname, "pkg-web");
  const mod = await import(pathToFileURL(path.join(dir, "rhoella_wasm.js")).href);
  const bytes = readFileSync(path.join(dir, "rhoella_wasm_bg.wasm"));
  await mod.default({ module_or_path: bytes });

  const bundle = new mod.WasmBundle("en-US");
  bundle.add_resource("hello = Hello, { $name }!\n");
  assert.equal(bundle.format("hello", null, { name: "world" }), "Hello, world!");
  assert.equal(bundle.has_message("hello"), true);
  assert.deepEqual(Array.from(bundle.message_ids()), ["hello"]);
  assert.deepEqual(Array.from(bundle.message_attributes("hello")), []);
  bundle.free();

  assert.equal(mod.mf2_format("hello {$place}", { place: "world" }, "en-US"), "hello \u2068world\u2069");
  assert.equal(mod.mf2_format(".local $a = {|bar|} {{bar {$a}}}", {}, "en-US"), "bar \u2068bar\u2069");
  assert.equal(mod.mf2_format_with("hello {$place}", { place: "world" }, "en-US", "none").text, "hello world");
  assert.throws(() => mod.mf2_format("hello {", {}, "en-US"), /ParseError.*expected a literal or a variable/i);

  // The CLDR locale surface over the text seam (rhoella/rhoella-ts#109):
  // the manifest + artifact texts attached with set_cldr_manifest /
  // add_cldr_artifact drive the exported CLDR functions.
  const crypto = require("node:crypto");
  const seal = (text) => crypto.createHash("sha256").update(text).digest("hex");
  const pluralRules = JSON.stringify({ cardinal: { en: { one: "i = 1 and v = 0", other: "" } } });
  const listPatterns = JSON.stringify({
    locales: {
      en: {
        types: {
          standard: { "2": "{0} and {1}", start: "{0}, {1}", middle: "{0}, {1}", end: "{0}, and {1}" },
        },
      },
    },
  });
  mod.set_cldr_manifest(
    JSON.stringify({
      cldr_release: "0.0-test",
      locales: ["en"],
      artifacts: {
        "plural-rules.json": { sha256: seal(pluralRules) },
        "list-patterns.json": { sha256: seal(listPatterns) },
      },
    }),
  );
  mod.add_cldr_artifact("plural-rules.json", pluralRules);
  mod.add_cldr_artifact("list-patterns.json", listPatterns);
  assert.equal(mod.plural_category("1", "en"), "one");
  assert.equal(mod.plural_category("2", "en"), "other");
  assert.deepEqual(mod.plural_rules("en"), { one: "i = 1 and v = 0", other: "" });
  assert.equal(mod.list(["a", "b", "c"], "en"), "a, b, and c");
  assert.equal(mod.list(["a", "b"], "en"), "a and b");
  assert.equal(mod.list(["a"], "en"), "a");
  assert.equal(mod.verify(), true);
  assert.throws(() => mod.number_patterns("en"), /CldrError.*not in the package manifest/);

  // The segmentation, transforms and unit-conversion surfaces over the
  // attached package (fixtures/cldr): a fresh manifest carries the five
  // artifacts the surfaces read.
  const fs = require("node:fs");
  const fixtures = path.join(__dirname, "..", "..", "fixtures", "cldr");
  const artifactNames = [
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
  const artifactTexts = {};
  const seals = {};
  for (const name of artifactNames) {
    const text = fs.readFileSync(path.join(fixtures, name), "utf8");
    artifactTexts[name] = text;
    seals[name] = { sha256: seal(text) };
  }
  mod.set_cldr_manifest(JSON.stringify({ cldr_release: "49.1.0", locales: ["en"], artifacts: seals }));
  for (const name of artifactNames) mod.add_cldr_artifact(name, artifactTexts[name]);
  assert.equal(mod.verify(), true);
  assert.deepEqual(Array.from(mod.grapheme_boundaries("a👍🏽b")), [0, 1, 3, 4]);
  assert.deepEqual(Array.from(mod.word_boundaries("Hello, world!")), [0, 5, 6, 7, 12, 13]);
  assert.deepEqual(Array.from(mod.segment("Hello world", "line")), ["Hello ", "world"]);
  assert.equal(mod.transforms().length, 380);
  assert.equal(mod.transliterate("Привет мир", "Cyrillic-Latin"), "Privet mir");
  assert.equal(mod.convert_unit("1", "kilometer", "meter"), "1000");
  assert.equal(mod.unit_quantity("kilometer"), "length");

  // Case mapping, catalog QA/diff, pseudo-localization and the
  // supplementary register (rhoella/rhoella#495).
  assert.equal(mod.case_map("ß", null, "upper"), "SS");
  assert.equal(mod.case_map("i", "tr", "upper"), "İ");
  assert.equal(mod.case_map("ǆ", null, "title"), "ǅ");
  assert.equal(mod.case_map("ß", null, "fold"), "ss");
  assert.deepEqual(
    Array.from(mod.qa_catalog("greet = Hello { $name }\n", "greet = Salut\n", "en", "fr")),
    [{ code: "missing-variable", entry: "greet", attribute: null, detail: "name", side: null }],
  );
  assert.deepEqual(Array.from(mod.diff_catalog("a = One\n", "a = Un\n")), [
    { code: "changed-value", entry: "a", attribute: null, detail: "" },
  ]);
  assert.equal(mod.pseudo_localize("Hello, world!"), "Ĥéļļó, ŵóŕļď!");
  assert.equal(mod.script_metadata("Latn").rank, 2);
  assert.equal(mod.script_metadata("Xxxx"), null);
  assert.equal(mod.territory_info("DE").population, 84119100);
  assert.equal(mod.primary_zone("DE"), "Europe/Berlin");
  assert.equal(mod.calendar_data("gregorian").calendar_system, "solar");
  assert.deepEqual(mod.code_mappings("AD"), { alpha3: "AND", fips10: "AN", numeric: "020" });
  assert.ok(Array.from(mod.language_group("gem")).includes("gmw"));
  assert.deepEqual(Array.from(mod.language_groups("en")), ["gmw"]);

  console.log("test wasm (web): ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
