// The rhoella/wasm export smoke: the WebAssembly core inside the installed
// rhoella package — initialised from the wasm bytes under Node — plus the
// rhoella/wasm-cldr browser loader (rhoella-ts#109): a sealed manifest and
// its plural-rules artifact served through an injected fetch, WebCrypto
// seal-verified before the wasm seam registers it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WasmCldrLoader, CldrSealError } from "rhoella/wasm-cldr";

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

assert.equal(mod.mf2_format("hello {$place}", { place: "world" }, "en-US"), "hello \u2068world\u2069");
assert.equal(mod.mf2_format(".local $a = {|bar|} {{bar {$a}}}", {}, "en-US"), "bar \u2068bar\u2069");
assert.equal(mod.mf2_format_with("hello {$place}", { place: "world" }, "en-US", "none").text, "hello world");
assert.equal(mod.mf2_format_parts("hello {$place}", { place: "world" }, "en-US", "none").parts[1].value, "world");
assert.throws(() => mod.mf2_format("hello {", {}, "en-US"), /ParseError.*expected a literal or a variable/i);

// The wasm CLDR surface + the verified loader.
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const pluralRules = JSON.stringify({ cardinal: { en: { one: "i = 1 and v = 0", other: "" } } });
const manifest = JSON.stringify({
  cldr_release: "0.0-test",
  locales: ["en"],
  artifacts: { "plural-rules.json": { sha256: sha256(pluralRules), bytes: Buffer.byteLength(pluralRules) } },
});
const respond = (text) => async () => ({
  ok: text !== undefined,
  status: text === undefined ? 404 : 200,
  arrayBuffer: async () => new TextEncoder().encode(text).buffer,
});
const loader = await WasmCldrLoader.create({
  wasm: mod,
  baseUrl: "https://example.test/cldr/",
  manifest,
  fetch: respond(pluralRules),
});
assert.deepEqual(await loader.load(["en"], ["plural"]), ["plural-rules.json"]);
assert.equal(mod.plural_category("1", "en"), "one");
assert.equal(mod.plural_category("2", "en"), "other");
assert.deepEqual(mod.plural_rules("en"), { one: "i = 1 and v = 0", other: "" });
assert.equal(mod.verify(), true);

// A tampered artifact is refused loudly by the loader: same length, wrong
// bytes -> checksum mismatch; truncated -> size mismatch.
const tampered = await WasmCldrLoader.create({
  wasm: mod,
  baseUrl: "https://example.test/cldr/",
  manifest,
  fetch: respond(pluralRules.replace("i = 1", "i = 2")),
});
await assert.rejects(
  () => tampered.load(["en"], ["plural"]),
  (error) => error instanceof CldrSealError && /checksum mismatch/.test(error.message),
);
const truncated = await WasmCldrLoader.create({
  wasm: mod,
  baseUrl: "https://example.test/cldr/",
  manifest,
  fetch: respond('{"cardinal":{"en":{"other":""}}}'),
});
await assert.rejects(
  () => truncated.load(["en"], ["plural"]),
  (error) => error instanceof CldrSealError && /size mismatch/.test(error.message),
);

console.log("smoke wasm: OK");
