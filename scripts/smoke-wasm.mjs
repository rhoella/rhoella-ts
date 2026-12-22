// The rhoella/wasm export smoke: the WebAssembly core inside the installed
// rhoella package — initialised from the wasm bytes under Node.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const mod = await import("rhoella/wasm");
const wasmPath = fileURLToPath(new URL("rhoella_wasm_bg.wasm", import.meta.resolve("rhoella/wasm")));
await mod.default({ module_or_path: readFileSync(wasmPath) });

const bundle = new mod.WasmBundle("en-US");
bundle.add_resource("hello = Hello, { $name }!\n");
assert.equal(bundle.format("hello", null, { name: "world" }), "Hello, world!");
assert.equal(bundle.has_message("hello"), true);
assert.deepEqual(bundle.message_ids(), ["hello"]);
assert.deepEqual(bundle.message_attributes("hello"), []);
bundle.free();

assert.equal(mod.mf2_format("hello {$place}", { place: "world" }, "en-US"), "hello world");
assert.equal(mod.mf2_format(".local $a = {|bar|} {{bar {$a}}}", {}, "en-US"), "bar bar");
assert.throws(() => mod.mf2_format("hello {", {}, "en-US"), /ParseError.*expected an operand/i);

console.log("smoke wasm: OK");
