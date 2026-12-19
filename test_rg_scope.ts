/**
 * The rg-scope parity (rhoella/rhoella#261): the host surface's rgScope
 * must match the Ruby reference exactly — the 16 rgPath declarations of
 * the CLDR supplemental rgScope.xml, in order.
 *
 *   node --experimental-strip-types --import tsx test_rg_scope.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { rgScope } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const oracle = JSON.parse(readFileSync("fixtures/rg-scope-oracle.json", "utf8")) as {
  cldr_release: string;
  rg_scope: string[];
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

const got = rgScope();
assert.deepStrictEqual(got, oracle.rg_scope);
assert.strictEqual(got.length, 16);
assert.strictEqual(
  got[0],
  "//supplementalData/currencyData/fractions/info[@iso4217='#'][@digits='*'][@rounding='*'][@cashDigits='*'][@cashRounding='*']",
);
assert.ok(got.includes("//supplementalData/weekData/firstDay[@day='*'][@territories='#']"));

console.log("test_rg_scope: ok");
