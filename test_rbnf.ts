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

// A fractional number is loud through both citation surfaces, with the
// reference's message (the pure evaluator and the host pre-check agree).
for (const call of [() => spellout(1.5), () => ordinal(1.5)]) {
  try {
    call();
    throw new Error("the fractional contract did not raise");
  } catch (e) {
    if (e instanceof UnsupportedRuleError && e.message === "not an integer: 1.5") continue;
    throw e;
  }
}

if (checked < 14_000) throw new Error(`oracle coverage collapsed: ${checked}`);
if (rendered < 14_000) throw new Error(`render coverage collapsed: ${rendered}`);
console.log(`rhoella typescript rbnf: ${checked} oracle cases match the reference (${rendered} renders)`);
