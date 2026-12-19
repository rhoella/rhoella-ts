/**
 * The numbers-families parity (rhoella/rhoella#254, #260, #262): the host
 * surface's compactDecimalFormats / compactDecimalPattern,
 * currencySpacing and numberSymbolsFor must match the Ruby reference
 * exactly across the oracle cases (738 rows).
 *
 *   node --experimental-strip-types --import tsx test_numbers_families.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  compactDecimalFormats,
  compactDecimalPattern,
  currencySpacing,
  numberSymbolsFor,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/numbers-families-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    locale: string;
    magnitude?: string;
    count?: string;
    style?: string;
    numbering_system?: string;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "compact_decimal_formats") {
    assert.deepStrictEqual(
      compactDecimalFormats(c.locale),
      c.want,
      `compact_decimal_formats ${c.locale}`,
    );
  } else if (c.kind === "compact_decimal_pattern") {
    assert.strictEqual(
      compactDecimalPattern(
        c.locale,
        c.magnitude as string,
        c.count as string,
        c.style as string,
      ),
      c.want,
      `compact_decimal_pattern ${c.locale} ${c.magnitude} ${c.count} ${c.style}`,
    );
  } else if (c.kind === "currency_spacing") {
    assert.deepStrictEqual(currencySpacing(c.locale), c.want, `currency_spacing ${c.locale}`);
  } else if (c.kind === "number_symbols_for") {
    assert.deepStrictEqual(
      numberSymbolsFor(c.locale, c.numbering_system as string),
      c.want,
      `number_symbols_for ${c.locale} ${c.numbering_system}`,
    );
  } else {
    assert.fail(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 738);

// The spelled-out laws.
assert.strictEqual(compactDecimalPattern("en", 1000), "0K");
assert.strictEqual(compactDecimalPattern("en", "1000000", "other", "long"), "0 million");
assert.strictEqual(compactDecimalPattern("en", "1000", "few", "short"), "0K");
assert.strictEqual(compactDecimalPattern("fr", "1000", "1", "long"), "mille");
assert.strictEqual(compactDecimalPattern("en", "1000", "other", "medium"), null);
assert.strictEqual(compactDecimalPattern("en", "100", "other", "short"), null);
assert.strictEqual(compactDecimalFormats("xx"), null);

const spacing = currencySpacing("en") as {
  before_currency: { insert_between: string; surrounding_match: string };
};
assert.strictEqual(spacing.before_currency.insert_between, " ");
assert.strictEqual(spacing.before_currency.surrounding_match, "[:digit:]");
assert.strictEqual(currencySpacing("xx"), null);

const latn = numberSymbolsFor("en") as {
  symbols: { decimal: string };
  decimal_pattern: string;
  percent_pattern: string;
  currency_pattern: string;
};
assert.strictEqual(latn.symbols.decimal, ".");
assert.strictEqual(latn.decimal_pattern, "#,##0.###");
assert.strictEqual(latn.percent_pattern, "#,##0%");
assert.strictEqual(latn.currency_pattern, "¤#,##0.00");
assert.strictEqual(
  (numberSymbolsFor("ar", "arab") as { symbols: { decimal: string } }).symbols.decimal,
  "٫",
);
assert.strictEqual(
  (numberSymbolsFor("hi", "deva") as { decimal_pattern: string }).decimal_pattern,
  "#,##,##0.###",
);
assert.strictEqual(numberSymbolsFor("en", "arab"), null);
assert.strictEqual(numberSymbolsFor("xx"), null);

console.log("test_numbers_families: ok");
