/**
 * The windows-zones parity (rhoella/rhoella#224): the host surface's
 * windowsZone / windowsZones / windowsZoneName must match the Ruby
 * reference exactly across the oracle cases (1,102 rows) — the 142 zone
 * defaults, the 505 territory entries, the fallback probes, the unknown
 * zone names, the 445 IANA reverse lookups and the unknown IANA ids —
 * plus the whole registry.
 *
 *   node --experimental-strip-types --import tsx test_windows_zones.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import { windowsZone, windowsZoneName, windowsZones } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

const oracle = JSON.parse(readFileSync("fixtures/windows-zones-oracle.json", "utf8")) as {
  cldr_release: string;
  zones: Record<string, Record<string, string[]>>;
  cases: Array<{
    kind: string;
    windows?: string;
    territory?: string;
    iana?: string;
    want: unknown;
  }>;
};

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

assert.deepStrictEqual(windowsZones(), oracle.zones);

let checked = 0;
for (const c of oracle.cases) {
  if (c.kind === "zone" || c.kind === "unknown_zone") {
    assert.deepStrictEqual(
      windowsZone(c.windows as string),
      c.want,
      `${c.kind} ${c.windows}`,
    );
  } else if (c.kind === "zone_territory" || c.kind === "fallback") {
    assert.deepStrictEqual(
      windowsZone(c.windows as string, c.territory as string),
      c.want,
      `${c.kind} ${c.windows}/${c.territory}`,
    );
  } else if (c.kind === "zone_name" || c.kind === "unknown_zone_name") {
    assert.strictEqual(windowsZoneName(c.iana as string), c.want, `${c.kind} ${c.iana}`);
  } else {
    throw new Error(`unknown oracle kind ${c.kind}`);
  }
  checked += 1;
}
assert.strictEqual(checked, 1102);

// The spelled-out laws.
assert.deepStrictEqual(windowsZone("Eastern Standard Time"), ["America/New_York"]);
assert.deepStrictEqual(windowsZone("Eastern Standard Time", "CA"), [
  "America/Toronto",
  "America/Iqaluit",
]);
assert.deepStrictEqual(windowsZone("Eastern Standard Time", "FR"), ["America/New_York"]);
assert.deepStrictEqual(windowsZone("UTC-11", "ZZ"), ["Etc/GMT+11"]);
assert.strictEqual(windowsZone("Nope Standard Time"), null);
assert.strictEqual(Object.keys(windowsZones()).length, 142);
assert.strictEqual(windowsZoneName("America/New_York"), "Eastern Standard Time");
assert.strictEqual(windowsZoneName("Europe/London"), "GMT Standard Time");
assert.strictEqual(windowsZoneName("Nope/Zone"), null);

console.log("test_windows_zones: ok");
