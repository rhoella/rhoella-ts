/**
 * The extension-surfaces parity (rhoella/rhoella#248-#251): the host
 * surface's localeKeywords / segmentations / sentenceSuppressions /
 * unitGender / unitGrammaticalPattern / emojiDerivedAnnotation /
 * emojiDerivedAnnotations must match the Ruby reference exactly across
 * the oracle cases (123 rows) plus the en segmentations record.
 *
 *   node --experimental-strip-types --import tsx test_extensions.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  emojiDerivedAnnotation,
  emojiDerivedAnnotations,
  localeKeywords,
  segmentations,
  sentenceSuppressions,
  unitGender,
  unitGrammaticalPattern,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/extensions-oracle.json", "utf8")) as {
  cldr_release: string;
  segmentations: Record<string, unknown>;
  cases: Array<{
    kind: string;
    locale?: string;
    unit?: string;
    form?: string;
    count?: string;
    grammatical_case?: string;
    emoji?: string;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(segmentations("en"), oracle.segmentations);

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "keywords") {
    assert.deepStrictEqual(localeKeywords(c.locale as string), c.want, `keywords ${c.locale}`);
  } else if (c.kind === "segmentations") {
    assert.deepStrictEqual(segmentations(c.locale as string), c.want, `segmentations ${c.locale}`);
  } else if (c.kind === "sentence_suppressions") {
    assert.deepStrictEqual(
      sentenceSuppressions(c.locale as string),
      c.want,
      `suppressions ${c.locale}`,
    );
  } else if (c.kind === "unit_gender") {
    assert.strictEqual(
      unitGender(c.unit as string, c.locale as string, c.form as "long" | "short" | "narrow"),
      c.want,
      `gender ${c.locale}`,
    );
  } else if (c.kind === "unit_grammatical") {
    assert.strictEqual(
      unitGrammaticalPattern(
        c.unit as string,
        c.count as string,
        c.grammatical_case as string,
        c.locale as string,
        c.form as "long" | "short" | "narrow",
      ),
      c.want,
      `grammatical ${c.locale}`,
    );
  } else if (c.kind === "derived_count") {
    const map = emojiDerivedAnnotations(c.locale as string);
    if (c.want === null) {
      assert.strictEqual(map, null, String(c.locale));
    } else {
      assert.strictEqual(Object.keys(map as object).length, c.want as number, String(c.locale));
    }
  } else if (c.kind === "derived_annotation") {
    assert.deepStrictEqual(
      emojiDerivedAnnotation(c.emoji as string, c.locale as string),
      c.want,
      `derived ${c.emoji} @ ${c.locale}`,
    );
  } else {
    assert.fail(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 123);

// The spelled-out laws.
assert.deepStrictEqual(localeKeywords("de-u-co-phonebk"), { co: "phonebk" });
assert.deepStrictEqual(localeKeywords("en-US-u-ca-gregory-nu-latn"), { ca: "gregory", nu: "latn" });
assert.deepStrictEqual(localeKeywords("de-u-kr"), { kr: true });
assert.strictEqual(localeKeywords("en"), null);
assert.strictEqual(localeKeywords("en-x-u-foo"), null);
assert.strictEqual((sentenceSuppressions("en") as string[]).length, 151);
assert.strictEqual(sentenceSuppressions("ja"), null);
assert.strictEqual(segmentations("xx"), null);
assert.strictEqual(unitGender("length-kilometer", "de"), "masculine");
assert.strictEqual(unitGender("duration-hour", "de"), "feminine");
assert.strictEqual(unitGender("length-kilometer", "en"), null);
assert.strictEqual(
  unitGrammaticalPattern("length-kilometer", "other", "dative", "de"),
  "{0} Kilometern",
);
assert.strictEqual(unitGrammaticalPattern("length-kilometer", "other", "nope", "de"), null);
assert.strictEqual(Object.keys(emojiDerivedAnnotations("en") as object).length, 2386);
assert.strictEqual(Object.keys(emojiDerivedAnnotations("en-AU") as object).length, 670);
assert.strictEqual(
  (emojiDerivedAnnotation("👋🏻", "en") as { tts: string[] }).tts[0],
  "waving hand: light skin tone",
);
assert.strictEqual(emojiDerivedAnnotation("😀", "en"), null);

console.log("test_extensions: ok");
