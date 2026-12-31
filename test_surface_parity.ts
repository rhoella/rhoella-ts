/**
 * Cross-leg public surface parity matrix (rhoella/rhoella-rs#127):
 * testsuite/surfaces.json (rhoella-testsuite v0.1.20) records every
 * public surface and the name each leg exports it under. This test
 * diffs the TypeScript package's exported functions against the
 * matrix's `ts` column, and the wasm-bindgen exports of
 * crates/wasm/src/lib.rs against the `wasm` column — a surface removed
 * from any leg without regenerating the matrix fails here. The leg may
 * add exports the snapshot predates (rhoella-ts#109 added the CLDR
 * locale surface; rhoella/rhoella#442 added the five segmentation
 * surfaces, recorded Ruby-only in v0.1.22): each new export must name
 * a surface id the matrix already carries — its canonical snake_case
 * id — so the next regenerated matrix fills that row's column.
 *
 *   node --experimental-strip-types --import tsx test_surface_parity.ts
 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import * as rhoella from "./src/index.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

interface SurfaceRow {
  id: string;
  ruby: string | null;
  rust: string | null;
  ts: string | null;
  python: string | null;
  wasm: string | null;
}

interface Matrix {
  version: number;
  legs: string[];
  surfaces: SurfaceRow[];
}

const matrix = JSON.parse(
  readFileSync(path.join(ROOT, "testsuite", "surfaces.json"), "utf8"),
) as Matrix;

// Unique ids.
const ids = matrix.surfaces.map((row) => row.id);
assert.deepStrictEqual(ids, [...new Set(ids)], "surface ids are unique");
assert.deepStrictEqual(matrix.legs, ["ruby", "rust", "ts", "python", "wasm"]);

// The TypeScript column: every exported function (lowercase-initial
// names — the classes and constants are not function surfaces).
const actualTs = Object.keys(rhoella)
  .filter((name) => typeof (rhoella as Record<string, unknown>)[name] === "function")
  .filter((name) => !/^[A-Z]/.test(name))
  .sort();
const expectedTs = matrix.surfaces
  .map((row) => row.ts)
  .filter((name): name is string => typeof name === "string")
  .sort();
const missingTs = expectedTs.filter((name) => !actualTs.includes(name));
const extraTs = actualTs.filter((name) => !expectedTs.includes(name));
// The matrix is a snapshot (rhoella-testsuite v0.1.23). The leg may ADD
// exports the snapshot predates (rhoella/rhoella#442 added the five
// segmentation surfaces and #445 the seven transforms / unit-conversion
// surfaces, recorded Ruby-only in the snapshot), but it may not drop an
// export the matrix records, and every new export must name a surface
// the matrix already knows under its canonical snake_case id — the
// regenerated matrix then fills that row's ts column.
const snake = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
const unknownTs = extraTs.filter((name) => !ids.includes(snake(name)));
assert.deepStrictEqual(
  { missingTs, unknownTs },
  { missingTs: [], unknownTs: [] },
  `TS surface differs from testsuite/surfaces.json: missing ${JSON.stringify(missingTs)}, unknown extra ${JSON.stringify(unknownTs)}`,
);

// The wasm column: the wasm-bindgen free functions plus the
// WasmBundle methods (the constructor is not a named surface).
const wasmSource = readFileSync(path.join(ROOT, "crates", "wasm", "src", "lib.rs"), "utf8");
const actualWasm: string[] = [];
for (const match of wasmSource.matchAll(
  /#\[wasm_bindgen\]\s*(?:(?:#\[[^\]]*\]\s*)*)pub fn ([a-z][A-Za-z0-9_]*)/g,
)) {
  actualWasm.push(match[1]);
}
const implBlock = wasmSource.match(/#\[wasm_bindgen\]\s*impl WasmBundle \{([\s\S]*?)\n\}/);
assert.ok(implBlock, "impl WasmBundle block found");
for (const match of implBlock[1].matchAll(/pub fn ([a-z][A-Za-z0-9_]*)/g)) {
  if (match[1] !== "new") actualWasm.push(`WasmBundle.${match[1]}`);
}
actualWasm.sort();
const expectedWasm = matrix.surfaces
  .map((row) => row.wasm)
  .filter((name): name is string => typeof name === "string")
  .sort();
// The matrix is a snapshot (rhoella-testsuite v0.1.20). The wasm leg may
// ADD exports the snapshot predates (rhoella-ts#109 added the CLDR
// locale surface), but it may not drop an export the matrix records, and
// every new export must name a surface the matrix already knows under
// its canonical snake_case id — the regenerated matrix then fills that
// row's wasm column.
const missingWasm = expectedWasm.filter((name) => !actualWasm.includes(name));
const extraWasm = actualWasm.filter((name) => !expectedWasm.includes(name));
const unknownWasm = extraWasm.filter((name) => !ids.includes(name));
assert.deepStrictEqual(missingWasm, [], `wasm exports dropped since testsuite/surfaces.json: ${JSON.stringify(missingWasm)}`);
assert.deepStrictEqual(unknownWasm, [], `wasm exports not naming a testsuite/surfaces.json surface id: ${JSON.stringify(unknownWasm)}`);

// The four main legs agree on a substantial common core.
const shared = matrix.surfaces.filter(
  (row) => row.ruby && row.rust && row.ts && row.python,
).length;
assert.ok(shared >= 100, `shared four-leg surfaces: ${shared}`);

console.log(
  `surface parity: ts ${actualTs.length} exports (${extraTs.length} new surfaces the matrix predates), ` +
    `wasm ${actualWasm.length} exports ` +
    `(${expectedWasm.length} in the matrix, ${extraWasm.length} new surfaces the matrix predates) ` +
    `match testsuite/surfaces.json (${matrix.surfaces.length} surfaces, ${shared} shared by four legs)`,
);
