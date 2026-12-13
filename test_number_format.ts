/**
 * The derived number-format record parity (the plurimath reader
 * surface, rhoella-cldr#1): the pure readers and the native lane must
 * match the Ruby reference exactly across the oracle records — the
 * latn symbols, the minimum grouping digits, the grouping sizes, and
 * the patterns map (decimal / percent / currency — the ¤ placeholder
 * stays the host's to fill), with the subtag-ladder fallback (null for
 * a locale the package lacks). Run from the repository root: npm test
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { numberFormat } from "./src/index.js";
import { Cldr } from "./src/cldr.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

const oracle = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "cldr", "number-format-oracle.json"), "utf8"),
) as { cldr_release: string; records: Record<string, unknown> };

let checked = 0;
for (const [locale, want] of Object.entries(oracle.records)) {
  // The PURE reader pins the derivation (the native lane gets it when
  // the addon rebuilds against the released crate — test_native_cldr
  // compares the binding against this same surface).
  const got = Cldr.numberFormat(locale);
  if (want === null) {
    // The subtag-ladder fallback: `no` resolves to null.
    if (got !== null) throw new Error(`numberFormat ${locale} must be null`);
  } else {
    const gotText = JSON.stringify(got);
    const wantText = JSON.stringify(want);
    if (gotText !== wantText) {
      throw new Error(`numberFormat ${locale}: expected ${wantText}, got ${gotText}`);
    }
  }
  checked += 1;
}

// The completion wave's headline: the percent and currency patterns
// ride the record (CLDR's non-ASCII spaces baked verbatim).
const fr = Cldr.numberFormat("fr") as { patterns: Record<string, string> };
if (fr.patterns.percent !== "#,##0 %") {
  throw new Error(`fr percent: ${JSON.stringify(fr.patterns.percent)}`);
}
if (fr.patterns.currency !== "#,##0.00 ¤") {
  throw new Error(`fr currency: ${JSON.stringify(fr.patterns.currency)}`);
}

if (checked < 25) throw new Error(`oracle coverage collapsed: ${checked}`);
console.log(`rhoella typescript number formats: ${checked} locale records match the reference`);
