// Post-CJS-build step: tsc emits dist/cjs/*.js whose internal requires
// still carry .js specifiers; the package ships dist/*.cjs + .d.cts.
// Rename every emitted file and rewrite the internal relative
// specifiers (./x.js -> ./x.cjs).
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const dist = new URL("../dist/", import.meta.url);
const cjs = new URL("cjs/", dist);

for (const name of readdirSync(cjs)) {
  const stem = name.replace(/\.js$/, "").replace(/\.d\.ts$/, "");
  const target = stem + (name.endsWith(".d.ts") ? ".d.cts" : ".cjs");
  const text = readFileSync(new URL(name, cjs), "utf-8");
  const rewritten = text.replace(/(\.\/)[A-Za-z0-9_-]+\.js/g, (m) => m.replace(/\.js$/, ".cjs"));
  writeFileSync(new URL(target, dist), rewritten);
}

rmSync(cjs, { recursive: true, force: true });
console.log("finalize-cjs: dist/*.cjs and dist/*.d.cts written");
