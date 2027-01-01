#!/usr/bin/env node
/*
 * wasi-smoke.mjs — the CI smoke for the rhoella-wasi artifact
 * (rhoella/rhoella-ts#121): a small sealed CLDR subset built from
 * fixtures/cldr is preopened at /data of the wasm32-wasip3 component
 * under wasmtime, and one JSON request per line is driven over
 * stdin/stdout, asserting every response (version, cldr_load,
 * cldr_verify, cldr_release/locales, Fluent format with a CLDR plural
 * select and an attribute, mf2_format / mf2_format_parts, segment,
 * transliterate, convert_unit, unit_quantity, id echo and the error
 * shapes).
 *
 *   node scripts/wasi-smoke.mjs [path/to/rhoella-wasi.wasm]
 *
 * WASMTIME overrides the wasmtime binary (default: wasmtime on PATH).
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCldrSubset } from "./build-cldr-subset.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wasmPath = resolve(
  process.argv[2] ?? join(ROOT, "crates/wasi/target/wasm32-wasip3/release/rhoella-wasi.wasm"),
);
const wasmtime = process.env.WASMTIME ?? "wasmtime";

// The subset the smoke preopens at /data: the roots the exercised
// surfaces read (plural rules and number symbols for the Fluent/MF2
// cases, the segmentation rules and Unicode properties for segment, the
// transform catalogue and unit conversion tables).
const subsetDir = mkdtempSync(join(tmpdir(), "rhoella-wasi-"));
const built = buildCldrSubset({
  source: join(ROOT, "fixtures/cldr"),
  out: subsetDir,
  locales: ["en", "ja", "en-US"],
  families: [],
  roots: [
    "plural-rules.json",
    "plural-ranges.json",
    "number-symbols.json",
    "number-patterns.json",
    "numbering-systems.json",
    "list-patterns.json",
    "segmentation-rules.json",
    "unicode-properties.json",
    "segmentations.json",
    "transforms.json",
    "unit-conversion.json",
    "unit-preferences.json",
  ],
});
if (!built.ok) {
  console.error("wasi-smoke: the CLDR subset built from fixtures/cldr is incomplete", built.drift ?? built.missing);
  process.exit(1);
}

const child = spawn(wasmtime, ["run", "--dir", `${subsetDir}::/data`, wasmPath], {
  stdio: ["pipe", "pipe", "pipe"],
});
let stderr = "";
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});

const lines = [];
let waiter = null;
let exited = null;
child.on("exit", (code, signal) => {
  exited = { code, signal };
  if (waiter) {
    const w = waiter;
    waiter = null;
    w.reject(new Error(`rhoella-wasi exited (code ${code}, signal ${signal}): ${stderr.trim()}`));
  }
});
let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (waiter) {
      const w = waiter;
      waiter = null;
      w.resolve(line);
    } else {
      lines.push(line);
    }
  }
});

function nextLine() {
  if (lines.length > 0) return Promise.resolve(lines.shift());
  if (exited) return Promise.reject(new Error(`rhoella-wasi exited: ${JSON.stringify(exited)} ${stderr}`));
  return new Promise((resolveLine, rejectLine) => {
    waiter = { resolve: resolveLine, reject: rejectLine };
  });
}

async function send(request, raw = false) {
  child.stdin.write((raw ? request : JSON.stringify(request)) + "\n");
  const line = await nextLine();
  return JSON.parse(line);
}

let checks = 0;
const failures = [];
function check(condition, message, detail) {
  checks += 1;
  if (!condition) {
    failures.push(message);
    console.error(`FAIL ${message}`, detail === undefined ? "" : JSON.stringify(detail));
  }
}

const results = [];
async function run(request) {
  const response = await send(request);
  results.push({ request, response });
  return response;
}

try {
  // version
  {
    const r = await run({ op: "version" });
    check(r.ok === true, "version ok", r);
    check(r.name === "rhoella-wasi", "version name", r);
    check(r.version === "0.1.0", "version version", r);
    check(r.core === "0.3.83", "version core", r);
    check(r.os === "wasi", "version os", r);
  }

  // id echo
  {
    const r = await run({ op: "version", id: 7 });
    check(r.id === 7, "request id echoed", r);
  }

  // an op needing CLDR data before cldr_load fails loudly
  {
    const r = await run({
      op: "format",
      source: "items = { $n ->\n    [one] One item\n   *[other] { $n } items\n}",
      id: "items",
      args: { n: 1 },
      locale: "en",
    });
    check(r.ok === false && /CldrError|no sealed CLDR|no CLDR/i.test(r.error ?? ""), "format without CLDR data fails loudly", r);
  }

  // cldr_load from the preopened directory
  {
    const r = await run({ op: "cldr_load", dir: "/data" });
    check(r.ok === true, "cldr_load ok", r);
    check(r.release === "49.1.0", "cldr_load release 49.1.0", r);
    check(r.locales >= 3, "cldr_load locales", r);
    check(r.verified === false, "cldr_load verified flag", r);
  }
  {
    const r = await run({ op: "cldr_verify" });
    check(r.ok === true && r.verified === true, "cldr_verify ok", r);
  }
  {
    const r = await run({ op: "cldr_release" });
    check(r.ok === true && r.release === "49.1.0", "cldr_release", r);
  }
  {
    const r = await run({ op: "cldr_locales" });
    check(r.ok === true && Array.isArray(r.locales) && r.locales.includes("en") && r.locales.includes("ja"), "cldr_locales", r);
  }

  // Fluent: string variables
  {
    const r = await run({ op: "format", source: "hi = Hello, { $name }!", id: "hi", args: { name: "World" } });
    check(r.ok === true && r.value === "Hello, World!", "format string variable", r);
    check(Array.isArray(r.errors) && r.errors.length === 0, "format has no construction errors", r);
  }
  // Fluent: a CLDR plural select (numeric select arm through plural-rules.json)
  {
    const source = "items = { $n ->\n    [one] One item\n   *[other] { $n } items\n}";
    const one = await run({ op: "format", source, id: "items", args: { n: 1 }, locale: "en" });
    check(one.ok === true && one.value === "One item", "format plural select [one]", one);
    const other = await run({ op: "format", source, id: "items", args: { n: 5 }, locale: "en" });
    check(other.ok === true && other.value === "5 items", "format plural select [other]", other);
  }
  // Fluent: an attribute and the unknown-id error
  {
    const r = await run({
      op: "format",
      source: "msg = Value\n    .attr = Attribute { $x }",
      id: "msg",
      attribute: "attr",
      args: { x: 1 },
    });
    check(r.ok === true && r.value === "Attribute 1", "format attribute", r);
    const missing = await run({ op: "format", source: "a = A", id: "nope" });
    check(missing.ok === false && typeof missing.error === "string", "format unknown id is an error", missing);
  }

  // MessageFormat 2: the Default Bidi Strategy isolates a string placeholder
  {
    const r = await run({ op: "mf2_format", source: "hello {$place}", params: { place: "world" }, locale: "en-US" });
    check(r.ok === true && r.text === "hello \u2068world\u2069", "mf2_format default bidi isolation", r);
    check(Array.isArray(r.errors) && r.errors.length === 0, "mf2_format no errors", r);
  }
  {
    const r = await run({ op: "mf2_format", source: "hello {$place}", params: { place: "world" }, locale: "en-US", bidiIsolation: "none" });
    check(r.ok === true && r.text === "hello world", "mf2_format bidiIsolation none", r);
  }
  // MF2 :number over the loaded number-symbols.json
  {
    const r = await run({ op: "mf2_format", source: "{$x :number}", params: { x: 1234 }, locale: "en-US", bidiIsolation: "none" });
    check(r.ok === true && r.text === "1,234", "mf2_format :number groups with the loaded CLDR symbols", r);
  }
  // MF2 recoverable error: unresolved variable
  {
    const r = await run({ op: "mf2_format", source: "{$x :number}", params: {}, locale: "en-US", bidiIsolation: "none" });
    check(r.ok === true && r.text === "{$x}", "mf2_format unresolved variable falls back to the placeholder", r);
    check(Array.isArray(r.errors) && r.errors.length >= 1 && r.errors[0].type === "unresolved-variable", "mf2_format reports the recoverable error", r);
  }
  // MF2 parts
  {
    const r = await run({ op: "mf2_format_parts", source: "hello {$place}", params: { place: "world" }, locale: "en-US", bidiIsolation: "none" });
    check(r.ok === true && Array.isArray(r.parts) && r.parts.length > 0, "mf2_format_parts returns parts", r);
    const text = r.parts.map((part) => part.value ?? part.name ?? "").join("");
    check(text.includes("hello "), "mf2_format_parts carries the text", r);
  }

  // Segmentation
  {
    const r = await run({ op: "segment", text: "Hello 👋", kind: "grapheme" });
    check(r.ok === true && JSON.stringify(r.segments) === JSON.stringify(["H", "e", "l", "l", "o", " ", "👋"]), "segment grapheme", r);
  }
  // Transliteration
  {
    const r = await run({ op: "transliterate", text: "Привет", id: "Cyrillic-Latin" });
    check(r.ok === true && r.text === "Privet", "transliterate Cyrillic-Latin", r);
  }
  // Unit conversion
  {
    const r = await run({ op: "convert_unit", value: "1", from: "kilometer", to: "meter" });
    check(r.ok === true && r.value === "1000", "convert_unit kilometer to meter", r);
    const decimal = await run({ op: "convert_unit", value: 2.5, from: "kilometer", to: "meter" });
    check(decimal.ok === true && decimal.value === "2500", "convert_unit decimal value", decimal);
    const q = await run({ op: "unit_quantity", unit: "mile-per-hour" });
    check(q.ok === true && q.quantity === "speed", "unit_quantity", q);
  }

  // Error shapes: unknown op and invalid JSON
  {
    const r = await run({ op: "nope" });
    check(r.ok === false && /unknown op/.test(r.error ?? ""), "unknown op error", r);
    const bad = await send("not json", true);
    check(bad.ok === false && /invalid JSON/.test(bad.error ?? ""), "invalid JSON error", bad);
    const after = await run({ op: "version" });
    check(after.ok === true, "the server keeps serving after a malformed line", after);
  }
} catch (error) {
  failures.push(`exception: ${error.message}`);
  console.error(error);
}

child.stdin.end();
await new Promise((resolveExit) => {
  if (exited) return resolveExit();
  const timer = setTimeout(() => {
    child.kill();
    resolveExit();
  }, 10000);
  child.on("exit", () => {
    clearTimeout(timer);
    resolveExit();
  });
});
rmSync(subsetDir, { recursive: true, force: true });

if (failures.length > 0) {
  console.error(`wasi-smoke FAILED: ${failures.length} of ${checks} checks failed`);
  process.exit(1);
}
if (exited && exited.code !== 0) {
  console.error(`wasi-smoke FAILED: rhoella-wasi exited with code ${exited.code}`);
  process.exit(1);
}
console.log(`wasi-smoke: ${results.length} requests, ${checks} checks passed (${wasmPath})`);
