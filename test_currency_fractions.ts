/**
 * The currency fraction metadata parity (rhoella/rhoella#193): the host
 * surface's currencyFraction must match the Ruby reference exactly across
 * the oracle cases (82 rows) — the 75 listed codes' resolved fraction
 * records and the DEFAULT fallback for unlisted codes.
 *
 *   node --experimental-strip-types --import tsx test_currency_fractions.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { currencyFraction } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/currency-fractions-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{ kind: string; code: string; want: Record<string, number> }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  assert.deepStrictEqual(currencyFraction(c.code), c.want, `${c.kind} ${c.code}`);
  checked += 1;
}
assert.strictEqual(checked, 82);

// The spelled-out laws.
assert.deepStrictEqual(currencyFraction("JPY"), {
  digits: 0,
  rounding: 0,
  cash_digits: 0,
  cash_rounding: 0,
});
assert.deepStrictEqual(currencyFraction("CAD"), {
  digits: 2,
  rounding: 0,
  cash_digits: 2,
  cash_rounding: 5,
});
assert.deepStrictEqual(currencyFraction("DKK"), {
  digits: 2,
  rounding: 0,
  cash_digits: 2,
  cash_rounding: 50,
});
assert.deepStrictEqual(currencyFraction("MRU"), {
  digits: 2,
  rounding: 0,
  cash_digits: 2,
  cash_rounding: 20,
});
assert.deepStrictEqual(currencyFraction("HUF"), {
  digits: 0,
  rounding: 0,
  cash_digits: 0,
  cash_rounding: 5,
});
assert.deepStrictEqual(currencyFraction("AMD"), {
  digits: 2,
  rounding: 0,
  cash_digits: 0,
  cash_rounding: 0,
});
const usd = currencyFraction("USD");
assert.deepStrictEqual(usd, { digits: 2, rounding: 0, cash_digits: 2, cash_rounding: 0 });
assert.deepStrictEqual(currencyFraction("ZZZ"), usd);
assert.deepStrictEqual(currencyFraction("usd"), usd);

console.log("test_currency_fractions: ok");
