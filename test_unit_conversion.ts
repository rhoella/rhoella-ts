/**
 * CLDR unit conversion (rhoella/rhoella#445): the four surfaces —
 * convertUnit, convertUnitToParts, convertUnitToPreferred and
 * unitQuantity — replayed against the 600-case oracle (+ 11 error
 * cases) generated from the Ruby reference (tools/unit_conversion_oracle.rb
 * → fixtures/unit-conversion-oracle.json over the sealed CLDR 49.1
 * unit-conversion.json and the locale unit preferences), plus the
 * hand-checked contract cases: the error taxonomy (UnitConversionError
 * subclasses and RangeError for the reference's ArgumentError), number
 * and bigint values, the defaults and usage aliases of
 * convertUnitToPreferred, and the Context layer (the memos are dropped
 * with the data).
 *
 *   node --experimental-strip-types --import tsx test_unit_conversion.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  Cldr,
  IncompatibleUnitsError,
  UnitConversionError,
  UnknownUnitError,
  clearCldrData,
  convertUnit,
  convertUnitToParts,
  convertUnitToPreferred,
  unitQuantity,
  useCldrData,
} from "./src/index.js";
import type { UnitPart } from "./src/index.js";
import { Context } from "./src/context.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const attach = () =>
  useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

interface OracleCase {
  kind: "convert" | "parts" | "preferred" | "quantity";
  from?: string;
  to?: string | string[];
  value?: string;
  unit?: string;
  locale?: string;
  usage?: string;
  want: unknown;
}

interface OracleError {
  call: "convert" | "parts" | "preferred";
  args: unknown[];
  error: string;
}

const oracle = JSON.parse(
  readFileSync(path.join(ROOT, "fixtures", "unit-conversion-oracle.json"), "utf-8"),
) as { cldr_release: string; cases: OracleCase[]; errors: OracleError[] };

assert.equal(oracle.cldr_release, "49.1.0");
assert.equal(oracle.cases.length, 600);
assert.equal(oracle.errors.length, 11);

attach();
assert.equal(Cldr.release(), oracle.cldr_release);

let replayed = 0;
for (const c of oracle.cases) {
  if (c.kind === "convert") {
    assert.deepStrictEqual(
      convertUnit(c.value!, c.from!, c.to as string),
      c.want,
      `convert ${c.value} ${c.from} -> ${c.to}`,
    );
  } else if (c.kind === "parts") {
    assert.deepStrictEqual(
      convertUnitToParts(c.value!, c.from!, c.to!),
      c.want,
      `parts ${c.value} ${c.from} -> ${JSON.stringify(c.to)}`,
    );
  } else if (c.kind === "preferred") {
    assert.deepStrictEqual(
      convertUnitToPreferred(c.value!, c.from!, { locale: c.locale, usage: c.usage }),
      c.want,
      `preferred ${c.value} ${c.from} ${c.locale}/${c.usage}`,
    );
  } else {
    assert.deepStrictEqual(unitQuantity(c.unit!), c.want, `quantity ${c.unit}`);
  }
  replayed += 1;
}
assert.equal(replayed, 600);

// The errors: the subclass instances, and RangeError for the
// reference's ArgumentError (a mixed unit as the source/target of a
// single value, a non-numeric value).
const ERROR_CLASSES: Record<string, new (...args: never[]) => Error> = {
  UnknownUnitError,
  IncompatibleUnitsError,
  Error: UnitConversionError,
  ArgumentError: RangeError,
};
for (const e of oracle.errors) {
  const args = e.args as [string, string, unknown];
  // The two Beaufort error cases exercise a negative force/speed: the
  // oracle records the magnitude in `args` but the Ruby generator
  // called convert_unit(-10, …).
  const beaufortNegative =
    e.call === "convert" &&
    e.error === "Error" &&
    (args[1] === "beaufort" || args[2] === "beaufort");
  const value = beaufortNegative ? "-10" : args[0];
  let ran: () => unknown;
  if (e.call === "convert") {
    ran = () => convertUnit(value, args[1], args[2] as string);
  } else if (e.call === "parts") {
    ran = () => convertUnitToParts(args[0], args[1], args[2] as string | string[]);
  } else {
    ran = () => convertUnitToPreferred(args[0], args[1], { locale: args[2] as string });
  }
  assert.throws(
    ran,
    (err: unknown) => {
      const cls = ERROR_CLASSES[e.error];
      assert.ok(err instanceof cls, `${e.call} ${JSON.stringify(e.args)}: expected ${e.error}, got ${String(err)}`);
      if (e.error === "Error") {
        assert.ok(!(err instanceof UnknownUnitError));
        assert.ok(!(err instanceof IncompatibleUnitsError));
      }
      return true;
    },
    `${e.call} ${JSON.stringify(e.args)}`,
  );
}

// ---- hand-checked contract cases ------------------------------------------

// Value types: number and bigint convert like their decimal strings.
assert.equal(convertUnit(1, "kilometer", "meter"), "1000");
assert.equal(convertUnit(2.5, "kilometer", "meter"), "2500");
assert.equal(convertUnit(3n, "kilometer", "meter"), "3000");
assert.equal(convertUnit(" -40 ", "celsius", "fahrenheit"), "-40");

// convertUnitToPreferred defaults: locale en-US, usage default.
assert.deepStrictEqual(convertUnitToPreferred("5", "kilometer"), {
  unit: "mile",
  parts: [{ unit: "mile", value: "3.10685596118667" }],
});

// The usage alias table: music-track -> media.
assert.deepStrictEqual(
  convertUnitToPreferred("50", "second", { locale: "en-US", usage: "music-track" }),
  convertUnitToPreferred("50", "second", { locale: "en-US", usage: "media" }),
);

// The mixed-chain parts carry the sign on every part.
const neg = convertUnitToParts("-5.5", "foot", "foot-and-inch");
assert.equal(neg.length, 2);
assert.ok(neg[0].unit === "foot" && neg[1].unit === "inch");
assert.ok(neg[0].value.startsWith("-") && neg[1].value.startsWith("-"));

// unitQuantity: an unknown unit is null; a mixed chain has the shared quantity.
assert.equal(unitQuantity("nope"), null);
assert.equal(unitQuantity("foot-and-inch"), "length");
assert.equal(unitQuantity("mile-per-hour"), "speed");

// The sealed accessors are wired.
assert.equal(typeof Cldr.unitConversion(), "object");
const parts: UnitPart[] = [{ unit: "kilometer", value: "1" }];
assert.deepStrictEqual(parts[0], { unit: "kilometer", value: "1" });

// Context layer: the memos die with the data.
assert.ok(Context.unitConversion.size > 0, "unit-conversion memos live in Context");
attach();
assert.equal(Context.unitConversion.size, 0, "the memos are cleared with the data");
assert.equal(convertUnit("1", "kilometer", "meter"), "1000");
assert.ok(Context.unitConversion.size > 0);
clearCldrData();
assert.throws(() => convertUnit("1", "meter", "foot"), /rhoella-cldr|no CLDR data/i);
attach();

console.log("unit conversion: 600 oracle cases + 11 error cases + contract checks passed");
