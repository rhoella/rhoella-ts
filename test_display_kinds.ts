/**
 * The display-name setting vocabulary parity (rhoella/rhoella#171): the
 * host surface's displayName (key/type kinds) and codePattern must
 * match the Ruby reference exactly across the oracle cases — the
 * BCP 47 extension-key names, the compound "key@value" type names,
 * the "Language: {0}" code patterns (the {0} stays the host's), and
 * the quiet null lookups.
 *
 *   node --experimental-strip-types --import tsx test_display_kinds.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { codePattern, displayName, CldrError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/display-kinds-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    locale: string;
    want: string | null;
    display_kind?: string;
    code?: string;
    pattern_kind?: string;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  let got: string | null;
  if (c.kind === "name") {
    got = displayName(c.code as string, c.locale, c.display_kind as string);
  } else if (c.kind === "code_pattern") {
    got = codePattern(c.pattern_kind as string, c.locale);
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  assert.strictEqual(got, c.want, `${c.kind} ${c.locale} ${c.code ?? c.pattern_kind}`);
  checked += 1;
}
assert.ok(checked > 200, `oracle coverage collapsed: ${checked}`);

// The spelled-out laws: the setting names, the compound type code, the
// code patterns (the {0} stays the host's), the quiet lookups, and the
// loud unknown kinds.
assert.strictEqual(displayName("calendar", "en-US", "key"), "Calendar");
assert.strictEqual(displayName("calendar@buddhist", "en-US", "type"), "Buddhist Calendar");
assert.strictEqual(codePattern("language", "en-US"), "Language: {0}");
assert.strictEqual(displayName("nosuch", "en-US", "key"), null);
assert.strictEqual(displayName("calendar@nosuch", "en-US", "type"), null);
assert.strictEqual(displayName("no-at-sign", "en-US", "type"), null);
assert.strictEqual(codePattern("language", "no"), null);
assert.throws(() => displayName("x", "en-US", "font"), CldrError);
assert.throws(() => codePattern("font", "en-US"), CldrError);

console.log("test_display_kinds: ok");
