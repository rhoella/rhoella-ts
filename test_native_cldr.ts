/**
 * Native CLDR parity (rhoella#31): the napi binding's full CLDR surface
 * against the pure TypeScript readers, over the sealed fixtures. Skips
 * cleanly when the addon is not built.
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadNapiAddon } from "./src/native.js";
import * as Rhoella from "./src/index.js";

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

// The unit vocabulary: binding vs host routing (which itself dispatches
// to the binding), including a counted compound and the subtag ladder.
for (const unit of ["length-kilometer", "speed-kilometer-per-hour", "mass-kilogram"]) {
  for (const form of ["long", "short", "narrow"]) {
    assert.equal(
      (addon.cldrUnitName as (...a: unknown[]) => unknown)(unit, "be", form),
      Rhoella.unitName(unit, "be", form),
      `unitName ${unit} ${form}`,
    );
    for (const count of ["0", "1", "2", "5", "21", "1.5"]) {
      assert.equal(
        (addon.cldrUnitPattern as (...a: unknown[]) => unknown)(unit, count, "ru", form),
        Rhoella.unitPattern(unit, count, "ru", form),
        `unitPattern ${unit} ${count} ${form}`,
      );
    }
  }
}
for (const compound of ["per", "times", "power2", "power3"]) {
  assert.equal(
    (addon.cldrUnitCompoundPattern as (...a: unknown[]) => unknown)(compound, null, "de", "long"),
    Rhoella.unitCompoundPattern(compound, null, "de", "long"),
    `compound ${compound}`,
  );
}
assert.equal(
  (addon.cldrUnitCompoundPattern as (...a: unknown[]) => unknown)("power2", "1", "en-US", "long"),
  Rhoella.unitCompoundPattern("power2", "1", "en-US", "long"),
  "compound power2/1",
);
assert.equal((addon.cldrUnitName as (...a: unknown[]) => unknown)("length-kilometer", "no", "long"), null, "no ladder");
console.log("native CLDR parity OK");
