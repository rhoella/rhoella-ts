/**
 * The RBNF fraction subset (rhoella/rhoella#170): a render per public
 * ruleset × fractional sample must match the Ruby reference exactly,
 * or the UnsupportedRuleError where the ruleset has no applicable
 * fraction rule. Run from the repository root: npm test
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { spellout, ordinal, UnsupportedRuleError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Case {
  kind: "fraction";
  locale: string;
  ruleset: string;
  n: string;
  want: string | null;
  error?: string;
}

const oracle = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "cldr", "rbnf-fractions-oracle.json"), "utf8"),
) as { cldr_release: string; cases: Case[] };

let checked = 0;
let rendered = 0;
for (const c of oracle.cases) {
  const surface = c.ruleset.includes("ordinal") ? ordinal : spellout;
  if (c.error) {
    try {
      surface(Number(c.n), { locale: c.locale, ruleset: c.ruleset });
      throw new Error(`fraction ${c.locale}/${c.ruleset}/${c.n}: expected an unsupported error`);
    } catch (e) {
      if (!(e instanceof UnsupportedRuleError)) throw e;
    }
  } else {
    const got = surface(Number(c.n), { locale: c.locale, ruleset: c.ruleset });
    if (got !== c.want) {
      throw new Error(`fraction ${c.locale}/${c.ruleset}/${c.n}: ${got} != ${c.want}`);
    }
    rendered += 1;
  }
  checked += 1;
}
if (checked < 5000) throw new Error(`fraction oracle coverage collapsed: ${checked}`);
console.log(`rhoella typescript rbnf fractions: ${checked} oracle cases match the reference (${rendered} renders)`);
