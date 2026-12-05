/**
 * Native Bundle parity (rhoella#31): the stateful napi bundle against
 * the pure TypeScript engine, over the default registry. Skips when the
 * addon is not built.
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadNapiAddon } from "./src/native.js";
import { Bundle } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

let addon: Record<string, unknown>;
try {
  addon = loadNapiAddon();
} catch (error) {
  console.log(`skip: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(0);
}

const dir = path.join(process.cwd(), "fixtures/cldr");
(addon.setCldrDataDir as (p: string) => void)(dir);
useNodeCldrData(dir);

const source = [
  "hello = Hello, { $name }!",
  "count = { $n -> [one] one thing *[other] { $n } things }",
  "foo = Faa",
  "    .bar = Bar",
].join("\n");

const NativeBundle = addon.NativeBundle as new () => {
  addResource(source: string): void;
  format(id: string, varsJson: string | null, attribute: string | null): string | null;
};
const native = new NativeBundle();
native.addResource(source);

const pure = new Bundle().addResource(source);

assert.equal(native.format("hello", JSON.stringify({ name: "X" }), null),
             pure.format("hello", { name: "X" }));
assert.equal(native.format("count", JSON.stringify({ n: "1" }), null),
             pure.format("count", { n: "1" }));
assert.equal(native.format("foo", null, "bar"), pure.format("foo", {}, "bar"));
const routed = new Bundle().addResource(source);
assert.equal(routed.format("hello", { name: "X" }), pure.format("hello", { name: "X" }));
assert.equal(routed.format("count", { n: "1" }), pure.format("count", { n: "1" }));
assert.equal(routed.format("foo", {}, "bar"), pure.format("foo", {}, "bar"));
console.log("native Bundle parity OK");
