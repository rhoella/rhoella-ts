/**
 * The parse-error message vectors (rhoella-testsuite
 * semantics/expected/parse-errors.json): the reference's exact error
 * text — the wording, the inspect form of an expected character, the
 * ten-back/twenty-forward character window — plus the argument-grammar
 * value cases. The class-only error vectors let this leg drift to
 * "near" where the reference says "at" (rhoella-rs#35).
 * Run from the repository root: npm test
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { format, FluentError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

// The selector cases render through the plural categories: the sealed
// data package must be attached first.
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Case {
  pattern: string;
  vars: Record<string, string>;
  messages: Record<string, string>;
  expected?: string;
  error?: string;
}

const cases: Record<string, Case> = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, "testsuite", "semantics", "expected", "parse-errors.json"),
    "utf8",
  ),
);

let total = 0;
for (const [caseId, c] of Object.entries(cases)) {
  let got: string;
  try {
    got = format(c.pattern, c.vars, c.messages);
  } catch (e) {
    if (!(e instanceof FluentError)) throw e;
    got = `error: ${e.message}`;
  }
  const want = c.error !== undefined ? `error: ${c.error}` : (c.expected as string);
  if (got !== want) {
    throw new Error(
      `${caseId}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`,
    );
  }
  total += 1;
}
if (total === 0) throw new Error("no parse-error vectors found");
console.log(`rhoella typescript parse-error messages: ${total} cases match the reference`);
