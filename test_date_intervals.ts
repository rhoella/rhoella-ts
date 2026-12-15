/**
 * Date interval-format parity (rhoella/rhoella#166): the host surface's
 * dateIntervalPatterns / dateIntervalPattern / intervalFormatFallback
 * must match the Ruby reference exactly across the oracle cases — the
 * skeleton greatest-difference maps, the composed patterns (a
 * difference the skeleton lacks resolves to the locale's
 * intervalFormatFallback), the fallback templates across the script
 * set, and the subtag-ladder fallback (null for a locale the package
 * lacks). The {0}/{1} placeholders stay the host's to fill.
 *
 *   node --experimental-strip-types --import tsx test_date_intervals.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  dateIntervalPattern,
  dateIntervalPatterns,
  intervalFormatFallback,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/date-intervals-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    locale: string;
    want: unknown;
    skeleton?: string;
    diff?: string;
  }>;
};

function checkAll(lane: string) {
  let checked = 0;
  for (const c of oracle.cases) {
    let got: unknown;
    switch (c.kind) {
      case "patterns":
        got = dateIntervalPatterns(c.locale, c.skeleton as string);
        break;
      case "pattern":
        got = dateIntervalPattern(c.locale, c.skeleton as string, c.diff as string);
        break;
      case "fallback":
        got = intervalFormatFallback(c.locale);
        break;
      default:
        throw new Error(`unknown oracle kind ${c.kind}`);
    }
    assert.deepStrictEqual(
      got,
      c.want === null ? null : c.want,
      `${lane} ${c.kind} ${c.locale}${c.skeleton ? `/${c.skeleton}` : ""}${c.diff ? `/${c.diff}` : ""}`,
    );
    checked += 1;
  }
  assert.ok(checked > 1_000, `oracle coverage collapsed: ${checked}`);
  return checked;
}

// The pure lane: the fixture bytes are rhoella-cldr v0.2.12 (the node
// reader over the fixture directory; the napi addon is not activated,
// so the readers run the pure path).
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));
checkAll("pure");

// The composition law, spelled out: a difference the skeleton lacks
// resolves to the LOCALE's own fallback template — the bytes are
// CLDR 49's, U+2009 THIN SPACE around the en dash included.
const THIN = " ";
assert.strictEqual(dateIntervalPattern("en-US", "yMMMd", "q"), `{0}${THIN}–${THIN}{1}`);
assert.strictEqual(dateIntervalPattern("ja", "yMMMd", "q"), "{0}～{1}");
assert.strictEqual(dateIntervalPattern("en-US", "yMMMd", "d"), `MMM d${THIN}–${THIN}d, y`);
// Quiet lookups.
assert.strictEqual(dateIntervalPatterns("en-US", "nosuch"), null);
assert.strictEqual(dateIntervalPattern("en-US", "nosuch", "d"), null);
assert.strictEqual(intervalFormatFallback("no"), null);
assert.strictEqual(dateIntervalPatterns("no", "yM"), null);

console.log("test_date_intervals: ok");
