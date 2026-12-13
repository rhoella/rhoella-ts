/**
 * The currency vocabulary: the pure readers and the native lane must
 * match the Ruby reference exactly across the oracle cases — display
 * names, the standard and narrow symbols (CLDR's fallback laws: narrow
 * takes standard, a currency without a symbol takes its ISO code),
 * per-count amount patterns composed as "{0} <name>", and the
 * subtag-ladder fallback (null for a locale the package lacks).
 * Run from the repository root: npm test
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  currencyName,
  currencySymbol,
  currencyPattern,
  CldrError,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Case {
  kind: "name" | "symbol" | "pattern";
  locale: string;
  want: string | null;
  code: string;
  form?: string;
  count?: string;
}

const oracle = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "cldr", "currency-oracle.json"), "utf8"),
) as { cldr_release: string; cases: Case[] };

let checked = 0;
for (const c of oracle.cases) {
  let got: string | null;
  try {
    if (c.kind === "name") {
      got = currencyName(c.code, c.locale);
    } else if (c.kind === "symbol") {
      got = currencySymbol(c.code, c.locale, c.form);
    } else {
      got = currencyPattern(c.code, c.count as string, c.locale);
    }
  } catch (e) {
    if (!(e instanceof CldrError)) throw e;
    throw new Error(`${c.kind} ${c.locale}/${c.code} raised on a value case: ${e.message}`);
  }
  if (got !== c.want) {
    throw new Error(
      `${c.kind} ${c.locale}/${c.code}${c.form ? `/${c.form}` : ""}${c.count ? `/${c.count}` : ""}` +
        `: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(got)}`,
    );
  }
  checked += 1;
}

// The loud contract: an unknown form or category, a currency the
// package does not carry; and the subtag ladder (no → null — the
// package carries nb).
const loud = (fn: () => unknown, fragment: string): void => {
  try {
    fn();
  } catch (e) {
    if (!(e instanceof CldrError)) throw e;
    if (!e.message.includes(fragment)) {
      throw new Error(`${fragment}: unexpected error ${e.message}`);
    }
    return;
  }
  throw new Error(`${fragment}: the loud contract did not raise`);
};

if (currencyName("USD", "no") !== null) {
  throw new Error("the subtag ladder: `no` must resolve to null (the package carries nb)");
}
loud(() => currencyName("ZZZ"), 'no currency "ZZZ"');
loud(() => currencySymbol("USD", "en-US", "wide"), "unknown currency form");
loud(() => currencyPattern("USD", "many-ish", "en-US"), "unknown plural category");

// The CLDR symbol fallback laws, pinned beside the oracle rows.
if (currencySymbol("TRY", "fr") !== "TRY") {
  throw new Error("the symbol fallback: a currency without a symbol resolves to its ISO code");
}

if (checked < 3_800) throw new Error(`oracle coverage collapsed: ${checked}`);
console.log(`rhoella typescript currencies: ${checked} oracle cases match the reference`);
