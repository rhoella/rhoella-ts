// Pack smoke (CJS): a plain require() of both entry points of the
// installed tarball — no tsx, no strip-types — driving one real engine
// run each (Bundle addResource + format; loadResource).
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { Bundle } = require("rhoella");
const { loadResource } = require("rhoella/node");
const { MessageFormat } = require("rhoella/intl-messageformat");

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
assert.strictEqual(typeof MessageFormat, "function");
const mf = new MessageFormat("en", "Hello {$name}", { bidiIsolation: "none" });
assert.strictEqual(mf.format({ name: "world" }), "Hello world");
console.log("rhoella CJS smoke: require + Bundle addResource/format + loadResource + intl-messageformat OK");
