/**
 * List-pattern width parity (rhoella/rhoella#167): the host surface's
 * list(items, {locale, conj, style}) must match the Ruby reference
 * exactly across the oracle cases — every conjunction × style × item
 * count across the script set, with the subtag-ladder fallback (the
 * ", " join for a locale the package lacks) and the graceful variant
 * fallback (a locale lacking the variant falls to the base type).
 *
 *   node --experimental-strip-types --import tsx test_list_styles.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { list, Cldr, CldrError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/list-styles-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    locale: string;
    conj: string;
    style: string;
    items: string[];
    want: string;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  const got = list(c.items, { locale: c.locale, conj: c.conj, style: c.style });
  assert.strictEqual(
    got,
    c.want,
    `${c.locale}/${c.conj}/${c.style} [${c.items.join("|")}]`,
  );
  checked += 1;
}
assert.ok(checked > 500, `oracle coverage collapsed: ${checked}`);

// The spelled-out laws: the ampersand short join, ja's corner comma
// through its short form, the bare narrow join, the ", " ladder miss,
// and the loud unknown style with its valid set.
assert.strictEqual(list(["A", "B", "C"], { locale: "en-US", style: "short" }), "A, B, & C");
assert.strictEqual(list(["A", "B", "C"], { locale: "ja", style: "short" }), "A、B、C");
assert.strictEqual(list(["A", "B"], { locale: "ja", conj: "or" }), "AまたはB");
assert.strictEqual(list(["A", "B"], { locale: "no", style: "short" }), "A, B");
assert.strictEqual(list(["A", "B"], { locale: "no", style: "narrow" }), "A, B");
assert.throws(
  () => list(["A"], { style: "compact" }),
  (error: unknown) =>
    error instanceof CldrError &&
    error.message === 'unknown list style "compact" (standard, short, narrow)',
);

// The pure reader lane directly (the host export routes native when the
// addon is built): the width variants must work there too.
assert.strictEqual(
  Cldr.list(["A", "B", "C"], { locale: "en-US", style: "short" }),
  "A, B, & C",
);
assert.strictEqual(Cldr.list(["A", "B"], { locale: "ja", conj: "or" }), "AまたはB");

console.log("test_list_styles: ok");
