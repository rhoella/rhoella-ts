/**
 * MessageFormat 2 — the v1 core subset (rhoella/rhoella#269): the
 * oracle cases from the Ruby reference (fixtures/mf2-oracle.json) —
 * patterns, escapes, placeholders, .input/.local declarations and the
 * mapped function registry — must be reproduced exactly.
 *
 *   node --experimental-strip-types --import tsx test_mf2.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { mf2Format, Mf2SyntaxError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Mf2Case {
  name: string;
  source: string;
  params: Record<string, string>;
  locale: string;
  want?: string;
  error?: string;
}

const oracle = JSON.parse(readFileSync("fixtures/mf2-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Mf2Case[];
};

let checked = 0;
for (const c of oracle.cases) {
  if (c.error === "syntax") {
    assert.throws(
      () => mf2Format(c.source, c.params, c.locale),
      Mf2SyntaxError,
      `${c.name}: expected a syntax error`,
    );
  } else {
    assert.strictEqual(mf2Format(c.source, c.params, c.locale), c.want, c.name);
  }
  checked += 1;
}
assert.strictEqual(checked, oracle.cases.length);
console.log(`typescript mf2 oracle: ${checked} cases match the ruby reference`);
