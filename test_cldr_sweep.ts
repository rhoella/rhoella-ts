/**
 * The CLDR all-locales sweep (rhoella/rhoella#264): every locale
 * surface that takes a locale, over every one of the 96 baked locales
 * — the full record the Ruby reference returns must be reproduced
 * exactly (deep JSON equality). 2,976 cases (31 surfaces x 96 locales).
 *
 *   node --experimental-strip-types --import tsx test_cldr_sweep.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import * as rhoellaIndex from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

interface SweepCase {
  surface: string;
  locale: string;
  want: unknown;
}

const sweep = JSON.parse(readFileSync("fixtures/cldr-sweep.json", "utf8")) as {
  cldr_release: string;
  surfaces: string[];
  cases: SweepCase[];
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

const surfaces = rhoellaIndex as unknown as Record<string, ((locale: string) => unknown) | undefined>;
const camel = (name: string): string => name.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());

let checked = 0;
for (const c of sweep.cases) {
  const fn = surfaces[camel(c.surface)];
  assert.equal(typeof fn, "function", `missing TS surface for ${c.surface}`);
  const got = fn!(c.locale);
  assert.deepStrictEqual(got, c.want, `${c.surface}(${c.locale})`);
  checked += 1;
}
assert.strictEqual(checked, sweep.cases.length);
assert.strictEqual(checked, sweep.surfaces.length * 96);
console.log(
  `typescript cldr sweep: ${checked} cases (${sweep.surfaces.length} surfaces x 96 locales) match the reference`,
);
