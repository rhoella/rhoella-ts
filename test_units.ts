/**
 * Units parity (rhoella#40): the pure-TS CLDR reader's unit surfaces
 * must match the Ruby reference exactly across the oracle cases
 * (fixtures/units-oracle.json) — display names in three forms,
 * pluralized patterns per count, and the compound patterns, over every
 * baked locale. Missing units are loud, never an English fallback.
 *
 * Run from the repository root:
 *   node --experimental-strip-types --import tsx test_units.ts
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  CldrError,
  unitCompoundPattern,
  unitName,
  unitPattern,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

const oracle: {
  cases: {
    names: [string, string, string, string | null][];
    patterns: [string, number, string, string, string | null][];
    compounds: [string, string, string, string | null][];
  };
} = JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures", "units-oracle.json"), "utf8"));

let names = 0;
for (const [unit, locale, form, want] of oracle.cases.names) {
  const got = unitName(unit, locale, form as "long" | "short" | "narrow");
  assert.strictEqual(got, want, `unitName(${JSON.stringify(unit)}, ${locale}, ${form})`);
  names += 1;
}

let patterns = 0;
for (const [unit, count, locale, form, want] of oracle.cases.patterns) {
  const got = unitPattern(unit, count, locale, form as "long" | "short" | "narrow");
  assert.strictEqual(
    got, want,
    `unitPattern(${JSON.stringify(unit)}, ${count}, ${locale}, ${form})`,
  );
  patterns += 1;
}

let compounds = 0;
for (const [kind, locale, form, want] of oracle.cases.compounds) {
  const got = unitCompoundPattern(kind, locale, form as "long" | "short" | "narrow");
  assert.strictEqual(got, want, `unitCompoundPattern(${kind}, ${locale}, ${form})`);
  compounds += 1;
}

assert.ok(names >= 8000, `names coverage collapsed: ${names}`);
assert.ok(patterns >= 6000, `patterns coverage collapsed: ${patterns}`);
assert.ok(compounds >= 1000, `compounds coverage collapsed: ${compounds}`);

assert.throws(
  () => unitName("length-nonesuch", "en"),
  (error: unknown) =>
    error instanceof CldrError && /carries no unit "length-nonesuch"/.test(error.message),
  "missing unit must raise CldrError",
);
assert.throws(
  () => unitCompoundPattern("perUnit", "en"),
  (error: unknown) =>
    error instanceof CldrError && /no compound unit pattern "perUnit"/.test(error.message),
  "missing compound kind must raise CldrError",
);
assert.throws(
  () => unitName("length-kilometer", "en", "wide" as "long"),
  (error: unknown) =>
    error instanceof CldrError && /unknown unit form/.test(error.message),
  "unknown form must raise CldrError",
);
assert.strictEqual(unitName("length-kilometer", "xx-YY"), null);
assert.strictEqual(unitPattern("length-kilometer", 2, "xx-YY"), null);
assert.strictEqual(unitCompoundPattern("per", "xx-YY"), null);

// CLDR 49's de draft carries patterns but no display name.
assert.throws(
  () => unitName("duration-day-person", "de"),
  (error: unknown) => error instanceof CldrError && /no display name/.test(error.message),
);
assert.strictEqual(unitPattern("duration-day-person", 2, "de"), "{0} Tage");

console.log(
  `rhoella typescript units: ${names} names, ${patterns} patterns, ` +
  `${compounds} compounds match the reference`,
);
