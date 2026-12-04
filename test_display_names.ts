/**
 * Display-name parity (rhoella#39): the pure-TS CLDR reader's
 * displayName must match the Ruby reference exactly across the oracle
 * cases (fixtures/display-names-oracle.json) — languages, scripts,
 * territories, subtag locales, unknown codes/locales (null).
 *
 * Run from the repository root:
 *   node --experimental-strip-types --import tsx test_display_names.ts
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { displayName } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

const oracle: { cases: [string, string, string, string | null][] } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "display-names-oracle.json"), "utf8"),
);

let checked = 0;
for (const [locale, kind, code, want] of oracle.cases) {
  const got = displayName(code, locale, kind as "language" | "script" | "territory");
  assert.strictEqual(got, want, `displayName(${JSON.stringify(code)}, ${locale}, ${kind})`);
  checked += 1;
}
console.log(`rhoella typescript display names: ${checked} oracle cases match the reference`);
