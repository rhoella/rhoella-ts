/**
 * The person-names parity (rhoella/rhoella#245): the host surface's
 * personNames / personNameOrder / personNamePattern must match the Ruby
 * reference exactly across the oracle cases (287 rows) plus the whole
 * en record.
 *
 *   node --experimental-strip-types --import tsx test_person_names.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { personNameOrder, personNamePattern, personNames } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/person-names-oracle.json", "utf8"),
) as {
  cldr_release: string;
  person_names_en: Record<string, unknown>;
  cases: Array<{
    kind: string;
    locale: string;
    options?: Record<string, string>;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(personNames("en"), oracle.person_names_en);

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "names") {
    assert.deepStrictEqual(personNames(c.locale), c.want, `names ${c.locale}`);
  } else if (c.kind === "order") {
    assert.strictEqual(personNameOrder(c.locale), c.want, `order ${c.locale}`);
  } else if (c.kind === "pattern") {
    const opts = c.options ?? {};
    assert.strictEqual(
      personNamePattern(c.locale, opts),
      c.want,
      `pattern ${c.locale} ${JSON.stringify(opts)}`,
    );
  } else {
    assert.fail(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 287);

// The spelled-out laws.
const en = personNames("en") as Record<string, unknown>;
assert.strictEqual(en.formality, "informal");
assert.strictEqual(en.length, "medium");
assert.strictEqual(en.initial, "{0}.");
assert.deepStrictEqual(personNames("en-US"), personNames("en"));
assert.deepStrictEqual(personNames("de-AT"), personNames("de"));
assert.strictEqual(personNames("xx"), null);
assert.strictEqual(personNameOrder("en"), "givenFirst");
assert.strictEqual(personNameOrder("ja"), "surnameFirst");
assert.strictEqual(personNameOrder("xx"), null);
assert.strictEqual(personNamePattern("en"), "{given-informal} {surname}");
assert.strictEqual(
  personNamePattern("en", {
    order: "givenFirst",
    length: "short",
    usage: "addressing",
    formality: "formal",
  }),
  "{title} {surname}",
);
assert.strictEqual(personNamePattern("en", { usage: "nope" }), null);
assert.strictEqual(personNamePattern("xx"), null);

console.log("test_person_names: ok");
