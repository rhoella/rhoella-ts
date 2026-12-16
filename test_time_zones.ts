/**
 * The time zone names parity (rhoella/rhoella#184): the host surface's
 * timeZoneName, timeZoneExemplarCity, metazoneName, timeZoneFormats and
 * timeZoneMetazone must match the Ruby reference exactly across the
 * oracle cases (8,197 rows) — the derived zone → metazone map, the
 * per-locale format templates, the zone names (zone-specific override
 * then metazone), the exemplar cities and the metazone names — plus the
 * subtag ladder, the lookup misses and the loud unknown width/kind.
 *
 *   node --experimental-strip-types --import tsx test_time_zones.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  metazoneName,
  timeZoneExemplarCity,
  timeZoneFormats,
  timeZoneMetazone,
  timeZoneName,
  CldrError,
} from "./src/index.js";
import { TIME_ZONE_KINDS, TIME_ZONE_WIDTHS } from "./src/cldr.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(
  readFileSync("fixtures/time-zones-oracle.json", "utf8"),
) as {
  cldr_release: string;
  cases: Array<{
    kind: string;
    locale?: string;
    zone?: string;
    metazone?: string;
    width?: string;
    tz_kind?: string;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let checked = 0;
for (const c of oracle.cases) {
  switch (c.kind) {
    case "zone_metazone":
      assert.strictEqual(timeZoneMetazone(c.zone as string), c.want, `zone_metazone ${c.zone}`);
      break;
    case "formats":
      assert.deepStrictEqual(timeZoneFormats(c.locale as string), c.want, `formats ${c.locale}`);
      break;
    case "zone_name":
      assert.strictEqual(
        timeZoneName(
          c.zone as string,
          c.locale as string,
          c.width as string,
          c.tz_kind as string,
        ),
        c.want,
        `zone_name ${c.locale} ${c.zone} ${c.width} ${c.tz_kind}`,
      );
      break;
    case "exemplar_city":
      assert.strictEqual(
        timeZoneExemplarCity(c.zone as string, c.locale as string),
        c.want,
        `exemplar_city ${c.locale} ${c.zone}`,
      );
      break;
    case "metazone_name":
      assert.strictEqual(
        metazoneName(
          c.metazone as string,
          c.locale as string,
          c.width as string,
          c.tz_kind as string,
        ),
        c.want,
        `metazone_name ${c.locale} ${c.metazone} ${c.width} ${c.tz_kind}`,
      );
      break;
    default:
      throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 8197);
assert.deepStrictEqual(TIME_ZONE_WIDTHS, ["long", "short"]);
assert.deepStrictEqual(TIME_ZONE_KINDS, ["generic", "standard", "daylight"]);

// The spelled-out laws.
assert.strictEqual(timeZoneMetazone("America/New_York"), "America_Eastern");
assert.strictEqual(timeZoneMetazone("Antarctica/Palmer"), null);
assert.strictEqual(timeZoneName("America/New_York", "en"), "Eastern Time");
assert.strictEqual(timeZoneName("America/New_York", "en", "short", "standard"), "EST");
assert.strictEqual(timeZoneName("America/New_York", "ja"), "米国東部時間");
assert.strictEqual(timeZoneName("Etc/UTC", "en", "long", "standard"), "Coordinated Universal Time");
assert.strictEqual(timeZoneName("Etc/UTC", "en"), null);
assert.strictEqual(timeZoneExemplarCity("America/New_York", "ja"), "ニューヨーク");
assert.strictEqual(timeZoneExemplarCity("America/New_York", "en"), null);
assert.strictEqual(metazoneName("America_Eastern", "en"), "Eastern Time");
assert.strictEqual(timeZoneName("America/New_York", "xx"), null);
assert.strictEqual(timeZoneFormats("xx"), null);
assert.strictEqual(timeZoneFormats("en")?.gmt_format, "GMT{0}");
assert.strictEqual(timeZoneFormats("en")?.fallback_format, "{1} ({0})");
assert.throws(
  () => timeZoneName("America/New_York", "en", "wide"),
  (err: unknown) =>
    err instanceof CldrError &&
    err.message === 'unknown time zone width "wide" (long, short)',
);
assert.throws(
  () => timeZoneName("America/New_York", "en", "long", "summer"),
  (err: unknown) =>
    err instanceof CldrError &&
    err.message === 'unknown time zone kind "summer" (generic, standard, daylight)',
);
assert.throws(
  () => metazoneName("America_Eastern", "en", "long", "summer"),
  CldrError,
);

console.log("test_time_zones: ok");
