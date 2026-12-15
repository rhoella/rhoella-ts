/**
 * The composed-unit vocabulary parity (rhoella/rhoella#168): the host
 * surface's unitSequence, durationPattern, coordinateUnitName and
 * coordinateUnitPattern must match the Ruby reference exactly across
 * the oracle cases — the mixed-unit listPattern composition, the
 * durationUnit patterns, the coordinateUnit display names and
 * direction templates, the subtag ladder and the misses.
 *
 *   node --experimental-strip-types --import tsx test_mixed_units.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  coordinateUnitName,
  coordinateUnitPattern,
  durationPattern,
  unitSequence,
  CldrError,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/mixed-units-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    locale: string;
    form?: string;
    want: string | null;
    items?: string[];
    type?: string;
    direction?: string;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  let got: string | null;
  switch (c.kind) {
    case "sequence":
      got = unitSequence(
        c.items as string[],
        c.locale,
        c.form as "long" | "short" | "narrow",
      );
      break;
    case "duration":
      got = durationPattern(c.type as string, c.locale);
      break;
    case "coordinate_name":
      got = coordinateUnitName(c.locale, c.form as "long" | "short" | "narrow");
      break;
    case "coordinate_pattern":
      got = coordinateUnitPattern(
        c.direction as string,
        c.locale,
        c.form as "long" | "short" | "narrow",
      );
      break;
    default:
      throw new Error(`unknown oracle kind ${c.kind}`);
  }
  assert.strictEqual(
    got,
    c.want,
    `${c.kind} ${c.locale} ${c.form ?? c.type ?? c.direction}`,
  );
  checked += 1;
}
assert.ok(checked > 800, `oracle coverage collapsed: ${checked}`);

// The spelled-out laws: the unit-sequence composition across locales and
// widths, the duration patterns, the coordinate names and templates, the
// quiet misses, and the loud unknown arguments.
assert.strictEqual(
  unitSequence(["1 h", "2 min", "3 s"], "de"),
  "1 h, 2 min und 3 s",
);
assert.strictEqual(unitSequence(["1 m", "30 cm"], "xx"), "1 m, 30 cm");
assert.strictEqual(durationPattern("hms", "en-US"), "h:mm:ss");
assert.strictEqual(coordinateUnitName("en-US"), "cardinal direction");
assert.strictEqual(coordinateUnitPattern("east", "en-US", "short"), "{0} E");
assert.strictEqual(coordinateUnitName("no"), null);
assert.strictEqual(durationPattern("hm", "no"), null);
assert.throws(() => unitSequence(["1 m"], "en-US", "wide"), CldrError);
assert.throws(() => durationPattern("msx", "en-US"), CldrError);
assert.throws(() => coordinateUnitPattern("up", "en-US"), CldrError);

console.log("test_mixed_units: ok");
