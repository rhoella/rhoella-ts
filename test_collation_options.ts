/**
 * The runtime collation options and collation search (rhoella/rhoella#270):
 * the ICU-gated oracle (fixtures/collation-options-oracle.json) — the
 * option-set signs (flat upper triangle), the optioned sort-key order
 * and the search vectors — must match the Ruby reference exactly.
 *
 *   node --experimental-strip-types --import tsx test_collation_options.ts
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  collationCompare,
  collationSearch,
  collationSortKey,
  setCldrDataDir,
  type CollationOptions,
} from "./src/collation.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
setCldrDataDir(path.join(ROOT, "fixtures", "cldr"));

interface OracleCase {
  name: string;
  options: Record<string, unknown>;
  signs: string;
}

interface SearchCase {
  name: string;
  haystack: string;
  needle: string;
  options: Record<string, unknown>;
  want: [number, number] | null;
}

const oracle = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "collation-options-oracle.json"), "utf8"),
) as { locale: string; strings: string[]; cases: OracleCase[]; search: SearchCase[] };

// the fixture's options are snake_case JSON; the wrapper takes camelCase
function toOptions(raw: Record<string, unknown>): CollationOptions {
  const out: CollationOptions = {};
  if (raw["strength"] !== undefined) out.strength = raw["strength"] as CollationOptions["strength"];
  if (raw["case_first"] !== undefined) out.caseFirst = raw["case_first"] as CollationOptions["caseFirst"];
  if (raw["case_level"] !== undefined) out.caseLevel = raw["case_level"] as boolean;
  if (raw["numeric"] !== undefined) out.numeric = raw["numeric"] as boolean;
  if (raw["ignore_punctuation"] !== undefined) {
    out.ignorePunctuation = raw["ignore_punctuation"] as boolean;
  }
  return out;
}

const sign = (n: number): string => (n < 0 ? "-" : n > 0 ? "+" : "0");

let checkedPairs = 0;
for (const c of oracle.cases) {
  const options = toOptions(c.options);
  const strings = oracle.strings;
  const n = strings.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const want = c.signs[idx];
      const got = collationCompare(strings[i], strings[j], oracle.locale, options);
      assert.strictEqual(
        sign(got),
        want,
        `${c.name}: ${JSON.stringify(strings[i])} vs ${JSON.stringify(strings[j])}`,
      );
      const ka = collationSortKey(strings[i], oracle.locale, options);
      const kb = collationSortKey(strings[j], oracle.locale, options);
      assert.strictEqual(
        sign(ka.compare(kb)),
        want,
        `${c.name}: key order ${strings[i]} vs ${strings[j]}`,
      );
      idx += 1;
      checkedPairs += 1;
    }
  }
}

for (const c of oracle.search) {
  const got = collationSearch(c.haystack, c.needle, oracle.locale, toOptions(c.options));
  assert.deepStrictEqual(got, c.want, c.name);
}

assert.throws(
  () => collationCompare("a", "b", "en", { bogus: true } as unknown as CollationOptions),
  /unknown collation option/,
);

console.log(
  `typescript collation options: ${checkedPairs} pairs and ${oracle.search.length} search vectors match the reference`,
);
