// Pack smoke (ESM): a plain import of both entry points of the
// installed tarball — no tsx, no strip-types — driving one real engine
// run each (Bundle addResource + format; loadResource).
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Bundle } from "rhoella";
import { loadResource } from "rhoella/node";

assert.strictEqual(typeof Bundle, "function");
assert.strictEqual(typeof loadResource, "function");

const bundle = new Bundle().addResource("greeting = Hello, { $name }!");
assert.strictEqual(bundle.format("greeting", { name: "World" }), "Hello, World!");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rhoella-smoke-"));
const file = path.join(dir, "sample.ftl");
fs.writeFileSync(file, "farewell = Goodbye, { $name }.\n");
assert.strictEqual(
  loadResource(file).format("farewell", { name: "World" }),
  "Goodbye, World.",
);
console.log("rhoella ESM smoke: import + Bundle addResource/format + loadResource OK");
