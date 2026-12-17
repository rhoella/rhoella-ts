/**
 * The territory-containment parity (rhoella/rhoella#221): the host
 * surface's territoryContainment / territoryContains / territoryContainers
 * must match the Ruby reference exactly across the oracle cases (371
 * rows) — the 35 container records, the contains lists, the inverse
 * containers and the unknown-code nil/empty rows.
 *
 *   node --experimental-strip-types --import tsx test_territory_containment.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  territoryContainers,
  territoryContainment,
  territoryContains,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/territory-containment-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{ kind: string; code: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "containment" || c.kind === "unknown_containment") {
    assert.deepStrictEqual(
      territoryContainment(c.code),
      c.want,
      `${c.kind} ${c.code}`,
    );
  } else if (c.kind === "contains" || c.kind === "unknown_contains") {
    assert.deepStrictEqual(
      territoryContains(c.code),
      c.want,
      `${c.kind} ${c.code}`,
    );
  } else if (c.kind === "containers" || c.kind === "unknown_containers") {
    assert.deepStrictEqual(
      territoryContainers(c.code),
      c.want,
      `${c.kind} ${c.code}`,
    );
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 371);

// The spelled-out laws.
assert.deepStrictEqual(territoryContainment("001"), {
  contains: ["019", "002", "150", "142", "009"],
  grouping: ["EU", "EZ", "UN"],
  deprecated: ["QU"],
});
assert.deepStrictEqual(territoryContainment("003"), {
  contains: ["021", "013", "029"],
  is_grouping: true,
});
assert.deepStrictEqual(territoryContains("021"), ["BM", "CA", "GL", "PM", "US"]);
assert.strictEqual(territoryContainment("US"), null);
assert.strictEqual(territoryContains("US"), null);
assert.deepStrictEqual(territoryContainers("US"), ["021", "UN"]);
assert.deepStrictEqual(territoryContainers("005"), ["019", "419"]);
assert.deepStrictEqual(territoryContainers("019"), ["001"]);
assert.deepStrictEqual(territoryContainers("DE"), ["155", "EU", "EZ", "UN"]);
assert.deepStrictEqual(territoryContainers("001"), []);
assert.deepStrictEqual(territoryContainers("ZZ"), []);

console.log("test_territory_containment: ok");
