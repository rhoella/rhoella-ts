/**
 * The cldr-misc-families parity (rhoella/rhoella#255-#259): the host
 * surface's exemplarCharacters / contextTransforms / contextTransform /
 * characterLabels / characterLabel / characterLabelPattern /
 * typographicNames / typographicName / localeLayout must match the Ruby
 * reference exactly across the oracle cases (3,681 rows).
 *
 *   node --experimental-strip-types --import tsx test_cldr_misc.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  exemplarCharacters,
  contextTransforms,
  contextTransform,
  characterLabels,
  characterLabel,
  characterLabelPattern,
  typographicNames,
  typographicName,
  localeLayout,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/cldr-misc-oracle.json", "utf8")) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    locale: string;
    usage?: string;
    context?: string;
    key?: string;
    code?: string;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "layout") {
    assert.deepStrictEqual(localeLayout(c.locale), c.want, `layout ${c.locale}`);
  } else if (c.kind === "context_transforms") {
    assert.deepStrictEqual(contextTransforms(c.locale), c.want, `context_transforms ${c.locale}`);
  } else if (c.kind === "context_transform") {
    assert.strictEqual(
      contextTransform(c.locale, c.usage as string, c.context as string),
      c.want,
      `context_transform ${c.locale} ${c.usage} ${c.context}`,
    );
  } else if (c.kind === "character_labels") {
    assert.deepStrictEqual(characterLabels(c.locale), c.want, `character_labels ${c.locale}`);
  } else if (c.kind === "character_label") {
    assert.strictEqual(
      characterLabel(c.locale, c.key as string),
      c.want,
      `character_label ${c.locale} ${c.key}`,
    );
  } else if (c.kind === "character_label_pattern") {
    assert.strictEqual(
      characterLabelPattern(c.locale, c.key as string),
      c.want,
      `character_label_pattern ${c.locale} ${c.key}`,
    );
  } else if (c.kind === "typographic_names") {
    assert.deepStrictEqual(typographicNames(c.locale), c.want, `typographic_names ${c.locale}`);
  } else if (c.kind === "typographic_name") {
    assert.strictEqual(
      typographicName(c.locale, c.code as string),
      c.want,
      `typographic_name ${c.locale} ${c.code}`,
    );
  } else if (c.kind === "exemplar_characters") {
    assert.deepStrictEqual(exemplarCharacters(c.locale), c.want, `exemplar_characters ${c.locale}`);
  } else {
    assert.fail(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 3681);

// The spelled-out laws.
assert.deepStrictEqual(localeLayout("en"), {
  character_order: "left-to-right",
  line_order: "top-to-bottom",
});
assert.strictEqual((localeLayout("ar") as { character_order: string }).character_order, "right-to-left");
assert.strictEqual(localeLayout("xx"), null);
assert.strictEqual(contextTransform("fr", "languages", "ui_list_or_menu"), "titlecase-firstword");
assert.deepStrictEqual(contextTransforms("ja"), {});
assert.strictEqual(contextTransform("ja", "languages", "stand_alone"), null);
assert.strictEqual(contextTransform("en", "languages", "bogus"), null);
assert.strictEqual(characterLabel("en", "digits"), "digit");
assert.strictEqual(characterLabel("de", "digits"), "Ziffern");
assert.strictEqual(characterLabelPattern("en", "strokes_count_one"), "{0} stroke");
assert.strictEqual(characterLabel("en", "bogus"), null);
assert.strictEqual(characterLabels("xx"), null);
assert.strictEqual(typographicName("en", "ital"), "italic");
assert.strictEqual(typographicName("en", "ital-subtype-1"), "cursive");
assert.strictEqual(typographicName("de", "ital"), "Kursivstellung");
assert.strictEqual(typographicName("en", "bogus"), null);
assert.strictEqual(typographicNames("xx"), null);
assert.strictEqual(
  (exemplarCharacters("en") as { exemplar_characters: string }).exemplar_characters,
  "[a b c d e f g h i j k l m n o p q r s t u v w x y z]",
);
assert.strictEqual(exemplarCharacters("xx"), null);

console.log("test_cldr_misc: ok");
