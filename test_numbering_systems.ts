/**
 * The numbering-systems parity (rhoella/rhoella#218): the host surface's
 * numberingSystem / numberingSystems / defaultNumberingSystem /
 * otherNumberingSystems must match the Ruby reference exactly across the
 * oracle cases (312 rows) — the 97 system records, the per-locale default
 * and other maps, the subtag ladder and the unknown-code / unknown-locale
 * nils — plus the whole registry.
 *
 *   node --experimental-strip-types --import tsx test_numbering_systems.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  defaultNumberingSystem,
  numberingSystem,
  numberingSystems,
  otherNumberingSystems,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/numbering-systems-oracle.json", "utf8"),
) as {
  cldr_release: string;
  registry: Record<string, Record<string, unknown>>;
  cases: Array<{
    kind: string;
    code?: string;
    locale?: string;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(numberingSystems(), oracle.registry);

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "system" || c.kind === "unknown_system") {
    assert.deepStrictEqual(
      numberingSystem(c.code as string),
      c.want,
      `${c.kind} ${c.code}`,
    );
  } else if (
    c.kind === "default" ||
    c.kind === "ladder_default" ||
    c.kind === "unknown_locale_default"
  ) {
    assert.strictEqual(
      defaultNumberingSystem(c.locale as string),
      c.want,
      `${c.kind} ${c.locale}`,
    );
  } else if (
    c.kind === "other" ||
    c.kind === "ladder_other" ||
    c.kind === "unknown_locale_other"
  ) {
    assert.deepStrictEqual(
      otherNumberingSystems(c.locale as string),
      c.want,
      `${c.kind} ${c.locale}`,
    );
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 312);

// The spelled-out laws.
assert.deepStrictEqual(numberingSystem("latn"), {
  type: "numeric",
  digits: "0123456789",
});
assert.deepStrictEqual(numberingSystem("arab"), {
  type: "numeric",
  digits: "٠١٢٣٤٥٦٧٨٩",
});
assert.deepStrictEqual(numberingSystem("roman"), {
  type: "algorithmic",
  rules: "roman-upper",
});
assert.deepStrictEqual(numberingSystem("hans"), {
  type: "algorithmic",
  rules: "zh/SpelloutRules/spellout-cardinal",
});
assert.strictEqual(numberingSystem("nope"), null);
assert.strictEqual(Object.keys(numberingSystems()).length, 97);
assert.strictEqual(defaultNumberingSystem("bn"), "beng");
assert.strictEqual(defaultNumberingSystem("fa"), "arabext");
assert.strictEqual(defaultNumberingSystem("mr"), "deva");
assert.strictEqual(defaultNumberingSystem("my"), "mymr");
assert.deepStrictEqual(otherNumberingSystems("zh"), {
  native: "hanidec",
  traditional: "hans",
  finance: "hansfin",
});
assert.deepStrictEqual(otherNumberingSystems("ja"), {
  native: "latn",
  traditional: "jpan",
  finance: "jpanfin",
});
assert.deepStrictEqual(otherNumberingSystems("en"), { native: "latn" });
assert.strictEqual(defaultNumberingSystem("zh-Hant-TW"), "latn");
assert.deepStrictEqual(
  otherNumberingSystems("zh-Hant-TW"),
  otherNumberingSystems("zh-Hant"),
);
assert.strictEqual(defaultNumberingSystem("xx"), null);
assert.strictEqual(otherNumberingSystems("xx"), null);

console.log("test_numbering_systems: ok");
