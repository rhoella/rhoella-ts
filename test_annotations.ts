/**
 * The emoji-annotations parity (rhoella/rhoella#239): the host surface's
 * emojiAnnotation / emojiAnnotations must match the Ruby reference
 * exactly across the oracle cases (385 rows) plus the whole en and
 * en-AU maps.
 *
 *   node --experimental-strip-types --import tsx test_annotations.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { emojiAnnotation, emojiAnnotations } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/annotations-oracle.json", "utf8"),
) as {
  cldr_release: string;
  en: Record<string, unknown>;
  en_au: Record<string, unknown>;
  cases: Array<{ kind: string; locale: string; emoji?: string; want: unknown }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(emojiAnnotations("en"), oracle.en);
assert.deepStrictEqual(emojiAnnotations("en-AU"), oracle.en_au);

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "count") {
    const map = emojiAnnotations(c.locale);
    if (c.want === null) {
      assert.strictEqual(map, null, c.locale);
    } else {
      assert.strictEqual(
        Object.keys(map as Record<string, unknown>).length,
        c.want as number,
        c.locale,
      );
    }
  } else if (c.kind === "annotation") {
    assert.deepStrictEqual(
      emojiAnnotation(c.emoji as string, c.locale),
      c.want,
      `${c.emoji} @ ${c.locale}`,
    );
  } else {
    assert.fail(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 385);

// The spelled-out laws.
const en = emojiAnnotations("en") as Record<string, { tts?: string[]; default?: string[] }>;
assert.strictEqual(Object.keys(en).length, 1975);
assert.strictEqual(en["😀"].tts?.[0], "grinning face");
assert.deepStrictEqual(emojiAnnotations("en-US"), emojiAnnotations("en"));
assert.deepStrictEqual(emojiAnnotations("de-AT"), emojiAnnotations("de"));
assert.strictEqual(Object.keys(emojiAnnotations("en-AU") as object).length, 310);
assert.deepStrictEqual(emojiAnnotation("😀", "en-AU"), emojiAnnotation("😀", "en"));
assert.notDeepStrictEqual(emojiAnnotation("😃", "en-AU"), emojiAnnotation("😃", "en"));
assert.strictEqual(
  (emojiAnnotation("👍", "en-US") as { tts: string[] }).tts[0],
  "thumbs up",
);
assert.strictEqual(emojiAnnotation("x", "en"), null);
assert.strictEqual(emojiAnnotations("xx"), null);
assert.strictEqual(emojiAnnotations("bo"), null);
assert.strictEqual(emojiAnnotations("nb-NO"), null);
assert.strictEqual(emojiAnnotation("😀", "nb-NO"), null);

console.log("test_annotations: ok");
