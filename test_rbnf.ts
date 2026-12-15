/**
 * The RBNF ruleset surface (discovery + the evaluator's reach): the
 * pure readers and the native lane must match the Ruby reference
 * exactly across the oracle cases — the discovery tables per locale
 * (the public rulesets; private %% rulesets stay out) and a render per
 * public ruleset × integer sample. The oracle records no unsupported
 * row: the evaluator's subset covers every public ruleset the package
 * carries. Run from the repository root: npm test
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { rbnfRulesets, spellout, ordinal, CldrError, UnsupportedRuleError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Case {
  kind: "rulesets" | "roles" | "render";
  locale: string;
  want: unknown;
  ruleset?: string;
  n?: number;
  error?: string;
}

const oracle = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "cldr", "rbnf-oracle.json"), "utf8"),
) as { cldr_release: string; cases: Case[] };

let checked = 0;
let rendered = 0;
for (const c of oracle.cases) {
  if (c.kind === "rulesets") {
    const got = rbnfRulesets(c.locale).rulesets;
    if (JSON.stringify(got) !== JSON.stringify(c.want)) {
      throw new Error(`rulesets ${c.locale}: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(got)}`);
    }
  } else if (c.kind === "roles") {
    const got = rbnfRulesets(c.locale).roles;
    if (JSON.stringify(got) !== JSON.stringify(c.want)) {
      throw new Error(`roles ${c.locale}: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(got)}`);
    }
  } else {
    const options = { locale: c.locale, ruleset: c.ruleset };
    const isOrdinal = (c.ruleset as string).includes("ordinal");
    let got: string;
    try {
      got = isOrdinal ? ordinal(c.n as number, options) : spellout(c.n as number, options);
    } catch (e) {
      throw new Error(`render ${c.locale}/${c.ruleset}/${c.n} raised: ${(e as Error).message}`);
    }
    if (c.error) {
      throw new Error(`render ${c.locale}/${c.ruleset}/${c.n}: the oracle pins ${c.error}, rendered ${JSON.stringify(got)}`);
    }
    if (got !== c.want) {
      throw new Error(
        `render ${c.locale}/${c.ruleset}/${c.n}: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(got)}`,
      );
    }
    rendered += 1;
  }
  checked += 1;
}

// The loud contract: a locale the package lacks raises CldrError
// carrying the reference's message (the rbnf family's law).
try {
  rbnfRulesets("xx");
  throw new Error("the loud contract did not raise");
} catch (e) {
  if (!(e instanceof CldrError)) throw e;
  if (!e.message.includes('no baked rbnf data for locale "xx"')) {
    throw new Error(`unexpected error: ${e.message}`);
  }
}

// The fraction subset (rhoella#170): a fractional number spells through
// the ruleset's fraction rule; a ruleset with no fraction rule is loud
// with the reference's message.
if (spellout(1.5) !== "one point five") throw new Error(`fraction spellout: ${spellout(1.5)}`);
if (ordinal(1.5) !== "1.5") throw new Error(`fraction ordinal: ${ordinal(1.5)}`);
if (spellout(0.5, { locale: "uk" }) !== "пʼять десятих") throw new Error("uk fraction");
try {
  spellout(1.5, { ruleset: "spellout-numbering" });
  throw new Error("the unsupported fraction contract did not raise");
} catch (e) {
  if (!(e instanceof UnsupportedRuleError) ||
      e.message !== "no fraction rule for 1.5 in %spellout-numbering (x.x, 0.x or x.0)") throw e;
}

if (checked < 14_000) throw new Error(`oracle coverage collapsed: ${checked}`);
if (rendered < 14_000) throw new Error(`render coverage collapsed: ${rendered}`);
console.log(`rhoella typescript rbnf: ${checked} oracle cases match the reference (${rendered} renders)`);
