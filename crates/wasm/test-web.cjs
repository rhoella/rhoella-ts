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

  console.log("test wasm (web): ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
