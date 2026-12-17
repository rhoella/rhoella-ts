/**
 * The locale-aliases parity (rhoella/rhoella#215): the host surface's
 * canonicalLocale must match the Ruby reference exactly across the oracle
 * cases (891 rows) — the Alias Rules loop, the BCP47 legacy rules, the
 * Territory Exception and the syntax canonicalization.
 *
 *   node --experimental-strip-types --import tsx test_locale_aliases.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { canonicalLocale } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/locale-aliases-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{ kind: string; locale: string; want: string }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  assert.strictEqual(canonicalLocale(c.locale), c.want, `${c.kind} ${c.locale}`);
  checked += 1;
}
assert.strictEqual(checked, 891);

// The spelled-out laws.
assert.strictEqual(canonicalLocale("iw"), "he");
assert.strictEqual(canonicalLocale("sh-RS"), "sr-Latn-RS");
assert.strictEqual(canonicalLocale("en-UK"), "en-GB");
assert.strictEqual(canonicalLocale("zh-guoyu"), "zh");
assert.strictEqual(canonicalLocale("ru-SU"), "ru-RU");
assert.strictEqual(canonicalLocale("uk-SU"), "uk-UA");
assert.strictEqual(canonicalLocale("en-SU"), "en-RU");
assert.strictEqual(canonicalLocale("und-hepburn-heploc"), "und-alalc97");
assert.strictEqual(canonicalLocale("zh-cmn-Hans"), "zh-Hans");
assert.strictEqual(canonicalLocale("i-mingo"), "see-x-i-mingo");
assert.strictEqual(canonicalLocale("EN-us"), "en-US");
assert.strictEqual(canonicalLocale("en-scouse-fonipa"), "en-fonipa-scouse");
assert.strictEqual(canonicalLocale("Latn-US"), "und-Latn-US");
assert.strictEqual(canonicalLocale("root"), "root");

console.log("test_locale_aliases: ok");
