/**
 * The unit vocabulary (the units-domain model): the pure readers and
 * the native lane must match the Ruby reference exactly across the
 * oracle cases — display names, per-count patterns (the count derives
 * the plural category through the package's rules), the compound
 * patterns, and the subtag-ladder fallback (null for a locale the
 * package lacks). Run from the repository root: npm test
 */
import * as fs from "node:fs";
import * as path from "node:path";
import {
  unitName,
  unitPattern,
  unitCompoundPattern,
  CldrError,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

// The sealed package must be attached first (the units domain needs it).
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Case {
  kind: "name" | "pattern" | "compound";
  locale: string;
  form: "long" | "short" | "narrow";
  want: string | null;
  unit?: string;
  count?: string;
  compound?: string;
}

const oracle = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "cldr", "units-oracle.json"), "utf8"),
) as { cldr_release: string; cases: Case[] };

let checked = 0;
const natives: number[] = [];
for (const c of oracle.cases) {
  let got: string | null;
  try {
    if (c.kind === "name") {
      got = unitName(c.unit as string, c.locale, c.form);
    } else if (c.kind === "pattern") {
      got = unitPattern(c.unit as string, c.count as string, c.locale, c.form);
    } else {
      got = unitCompoundPattern(
        c.compound as string,
        c.count ?? null,
        c.locale,
        c.form,
      );
    }
  } catch (e) {
    if (!(e instanceof CldrError)) throw e;
    throw new Error(`${c.kind} ${c.locale}/${c.form} raised on a value case: ${e.message}`);
  }
  if (got !== c.want) {
    throw new Error(
      `${c.kind} ${c.locale}/${c.form} ${JSON.stringify(c.unit ?? c.compound)}` +
        `${c.count ? `/${c.count}` : ""}: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(got)}`,
    );
  }
  checked += 1;
}

// The loud contract: unknown form, unit, compound, category; the count
// on per; and the subtag ladder (no → null — the package carries nb).
const loud = (fn: () => unknown, fragment: string): void => {
  try {
    fn();
  } catch (e) {
    if (!(e instanceof CldrError)) throw e;
    if (!e.message.includes(fragment)) {
      throw new Error(`${fragment}: unexpected error ${e.message}`);
    }
    natives.push(checked);
    return;
  }
  throw new Error(`${fragment}: the loud contract did not raise`);
};

if (unitName("length-kilometer", "no", "long") !== null) {
  throw new Error("the subtag ladder: `no` must resolve to null (the package carries nb)");
}
if (unitCompoundPattern("per", null, "xx", "long") !== null) {
  throw new Error("the subtag ladder: xx must resolve to null");
}
loud(() => unitName("no-such-unit"), 'no unit "no-such-unit"');
loud(() => unitName("length-kilometer", "en-US", "wide"), "unknown unit form");
loud(() => unitCompoundPattern("square", null, "en-US", "long"), "unknown unit compound");
loud(() => unitCompoundPattern("per", "1", "en-US", "long"), "takes no count");
loud(() => unitPattern("length-kilometer", "many-ish", "en-US", "long"), "unknown plural category");

if (checked < 6000) throw new Error(`oracle coverage collapsed: ${checked}`);
console.log(`rhoella typescript units: ${checked} oracle cases match the reference`);
