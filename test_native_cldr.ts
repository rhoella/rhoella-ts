/**
 * Native CLDR parity (rhoella#31): the napi binding's full CLDR surface
 * against the pure TypeScript readers, over the sealed fixtures. Skips
 * cleanly when the addon is not built.
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadNapiAddon } from "./src/native.ts";
import * as Rhoella from "./src/index.ts";

let addon: Record<string, (...args: unknown[]) => unknown>;
try {
  addon = loadNapiAddon() as Record<string, (...args: unknown[]) => unknown>;
} catch (error) {
  console.log(`skip: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(0);
}

const dir = path.join(process.cwd(), "fixtures/cldr");
if (!fs.existsSync(dir)) {
  console.log("skip: fixtures/cldr is absent");
  process.exit(0);
}

(addon.setCldrDataDir as (p: string) => void)(dir);
Rhoella.useCldrData((artifact) => fs.readFileSync(path.join(dir, artifact), "utf8"));

for (const locale of ["en", "fr", "de", "ja"]) {
  for (const n of [0, 1, 2, 5, 21, 100]) {
    assert.equal(
      (addon.spellout as (...a: unknown[]) => string)(n, locale, "spellout-cardinal"),
      Rhoella.spellout(n, { locale }),
      `spellout ${locale} ${n}`,
    );
    assert.equal(
      (addon.ordinal as (...a: unknown[]) => string)(n, locale, "spellout-ordinal"),
      Rhoella.ordinal(n, { locale }),
      `ordinal ${locale} ${n}`,
    );
  }
  assert.deepEqual(
    JSON.parse((addon.calendarSymbols as (...a: unknown[]) => string)(locale)),
    Rhoella.calendarSymbols(locale),
    `calendar ${locale}`,
  );
  assert.equal(
    (addon.displayName as (...a: unknown[]) => string)( "de", locale, "language"),
    Rhoella.displayName("de", locale),
    `display ${locale}`,
  );
  assert.deepEqual(
    JSON.parse((addon.numberFormat as (...a: unknown[]) => string)(locale)),
    Rhoella.numberFormat(locale),
    `numberFormat ${locale}`,
  );
}

assert.equal(
  (addon.pluralCategory as (...a: unknown[]) => string)("1", "ru", "cardinal"),
  Rhoella.pluralCategory("1", "ru"),
);
assert.equal(
  (addon.list as (...a: unknown[]) => string)(JSON.stringify(["a", "b", "c"]), "en", "and", "standard"),
  Rhoella.list(["a", "b", "c"]),
);
assert.equal((addon.cldrVerify as () => boolean)(), true);
console.log("native CLDR parity OK");
