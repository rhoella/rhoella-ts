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
  assert.throws(() => mod.display_name("de", "en"), /CldrError.*not in the package manifest/);

  console.log("test wasm (web): ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
