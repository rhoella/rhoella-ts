/**
 * The locale-display-pattern parity (rhoella/rhoella#437): the host
 * surface's localeDisplayPattern must match the Ruby reference exactly
 * across the oracle cases (106 rows) — every baked locale's three
 * patterns, the subtag ladder and the unknown-locale null.
 *
 *   node --experimental-strip-types --import tsx test_locale_display_pattern.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { localeDisplayPattern } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const oracle = JSON.parse(readFileSync("fixtures/locale-display-pattern-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{ kind: string; locale: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  assert.deepStrictEqual(localeDisplayPattern(c.locale), c.want, `${c.kind} ${c.locale}`);
  checked += 1;
}
assert.strictEqual(checked, 106);

// The spelled-out laws.
assert.deepStrictEqual(localeDisplayPattern("en"), {
  locale_pattern: "{0} ({1})",
  locale_separator: "{0}, {1}",
  locale_key_type_pattern: "{0}: {1}",
});
const zh = localeDisplayPattern("zh") as Record<string, string>;
assert.strictEqual(zh["locale_pattern"], "{0}\uFF08{1}\uFF09");
assert.strictEqual(zh["locale_separator"], "{0}\uFF0C{1}");
assert.strictEqual(zh["locale_key_type_pattern"], "{0}\uFF1A{1}");
assert.strictEqual((localeDisplayPattern("fr") as Record<string, string>)["locale_key_type_pattern"], "{0}\u202f: {1}");
assert.deepStrictEqual(localeDisplayPattern("fr-FR"), localeDisplayPattern("fr"));
assert.strictEqual(localeDisplayPattern("xx"), null);

console.log("test_locale_display_pattern: ok");
