/**
 * The grammatical-features parity (rhoella/rhoella#236): the host surface's
 * grammaticalFeatures / grammaticalDerivations / personListGender /
 * grammaticalData must match the Ruby reference exactly across the oracle
 * cases (154 rows) plus the whole record.
 *
 *   node --experimental-strip-types --import tsx test_grammatical_features.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  grammaticalData,
  grammaticalDerivations,
  grammaticalFeatures,
  personListGender,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/grammatical-features-oracle.json", "utf8"),
) as {
  cldr_release: string;
  grammatical_data: Record<string, unknown>;
  cases: Array<{ kind: string; locale: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(grammaticalData(), oracle.grammatical_data);

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "features") {
    assert.deepStrictEqual(grammaticalFeatures(c.locale), c.want, `features ${c.locale}`);
  } else if (c.kind === "derivations") {
    assert.deepStrictEqual(
      grammaticalDerivations(c.locale),
      c.want,
      `derivations ${c.locale}`,
    );
  } else if (c.kind === "person_list_gender") {
    assert.strictEqual(personListGender(c.locale), c.want, `person_list_gender ${c.locale}`);
  } else {
    assert.fail(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 154);

// The spelled-out laws.
assert.deepStrictEqual(grammaticalFeatures("de"), {
  grammatical_case: ["nominative", "genitive", "dative", "accusative"],
  grammatical_gender: ["masculine", "feminine", "neuter"],
});
assert.deepStrictEqual(grammaticalFeatures("en"), {});
assert.strictEqual(grammaticalFeatures("xx"), null);
assert.deepStrictEqual(grammaticalFeatures("de-AT"), grammaticalFeatures("de"));
const ru = grammaticalFeatures("ru") as {
  units: { grammatical_case: string[] };
};
assert.deepStrictEqual(ru.units.grammatical_case, [
  "nominative",
  "accusative",
  "dative",
  "genitive",
  "prepositional",
  "instrumental",
]);
const deDeriv = grammaticalDerivations("de") as {
  derive_compound: { gender: Record<string, string> };
};
assert.strictEqual(deDeriv.derive_compound.gender.times, "1");
assert.deepStrictEqual(grammaticalDerivations("es"), grammaticalDerivations("und"));
assert.deepStrictEqual(grammaticalDerivations("de-AT"), grammaticalDerivations("de"));
assert.strictEqual(personListGender("es"), "maleTaints");
assert.strictEqual(personListGender("is"), "mixedNeutral");
assert.strictEqual(personListGender("en"), "neutral");
assert.strictEqual(personListGender("zh-Hant-TW"), "maleTaints");
assert.strictEqual(personListGender("nb-NO"), null);
assert.strictEqual(
  Object.keys(grammaticalData().locales as Record<string, unknown>).length,
  61,
);

console.log("test_grammatical_features: ok");
