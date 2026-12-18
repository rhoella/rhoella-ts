/**
 * The subdivision-containment parity (rhoella/rhoella#227): the host
 * surface's subdivisionContains / subdivisionContainer /
 * subdivisionContainment must match the Ruby reference exactly across the
 * oracle cases (5,464 rows) — the 413 container contains lists, the 5,046
 * subdivision container lookups and the unknown probes — plus the whole
 * map.
 *
 *   node --experimental-strip-types --import tsx test_subdivision_containment.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  subdivisionContainer,
  subdivisionContainment,
  subdivisionContains,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/subdivision-containment-oracle.json", "utf8"),
) as {
  cldr_release: string;
  containment: Record<string, string[]>;
  cases: Array<{ kind: string; code: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(subdivisionContainment(), oracle.containment);

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "contains" || c.kind === "unknown_contains") {
    assert.deepStrictEqual(
      subdivisionContains(c.code),
      c.want,
      `${c.kind} ${c.code}`,
    );
  } else if (c.kind === "container" || c.kind === "unknown_container") {
    assert.strictEqual(
      subdivisionContainer(c.code),
      c.want,
      `${c.kind} ${c.code}`,
    );
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 5464);

// The spelled-out laws.
assert.deepStrictEqual(subdivisionContains("GB"), ["gbeng", "gbnir", "gbsct", "gbwls"]);
assert.deepStrictEqual(subdivisionContains("aznx"), [
  "azbab",
  "azcul",
  "azkan",
  "aznv",
  "azord",
  "azsad",
  "azsah",
  "azsar",
]);
assert.strictEqual(subdivisionContains("ZZ"), null);
assert.strictEqual(subdivisionContains("usak"), null);
assert.strictEqual(subdivisionContainer("usak"), "US");
assert.strictEqual(subdivisionContainer("azbab"), "aznx");
assert.strictEqual(subdivisionContainer("aznx"), "AZ");
assert.strictEqual(subdivisionContainer("US"), null);
assert.strictEqual(Object.keys(subdivisionContainment()).length, 413);

console.log("test_subdivision_containment: ok");
