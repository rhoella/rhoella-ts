/**
 * The relative-date vocabulary: the pure readers and the native lane
 * must match the Ruby reference exactly across the oracle cases —
 * field display names, the exact relatives (a locale that lacks an
 * exact form is a lookup miss → null), and the future/past
 * relative-time patterns (the count derives the plural category; the
 * {0} stays the host's to fill), with the subtag-ladder fallback (null
 * for a locale the package lacks). Run from the repository root: npm test
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { dateFieldName, relativeDate, relativeTimePattern, CldrError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Case {
  kind: "name" | "relative" | "time";
  locale: string;
  field: string;
  want: string | null;
  offset?: number;
  count?: string;
  direction?: string;
}

const oracle = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "cldr", "date-fields-oracle.json"), "utf8"),
) as { cldr_release: string; cases: Case[] };

let checked = 0;
for (const c of oracle.cases) {
  let got: string | null;
  try {
    if (c.kind === "name") {
      got = dateFieldName(c.field, c.locale);
    } else if (c.kind === "relative") {
      got = relativeDate(c.field, c.offset as number, c.locale);
    } else {
      got = relativeTimePattern(c.field, c.count as string, c.locale, c.direction);
    }
  } catch (e) {
    if (!(e instanceof CldrError)) throw e;
    throw new Error(`${c.kind} ${c.locale}/${c.field} raised on a value case: ${e.message}`);
  }
  if (got !== c.want) {
    throw new Error(
      `${c.kind} ${c.locale}/${c.field}/${c.offset ?? c.count ?? ""}/${c.direction ?? ""}: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(got)}`,
    );
  }
  checked += 1;
}

// The loud contract: an unknown field, category or direction; a field
// with no relative-time patterns at all; and the subtag ladder.
const loud = (fn: () => unknown, fragment: string): void => {
  try {
    fn();
  } catch (e) {
    if (!(e instanceof CldrError)) throw e;
    if (!e.message.includes(fragment)) {
      throw new Error(`${fragment}: unexpected error ${e.message}`);
    }
    return;
  }
  throw new Error(`${fragment}: the loud contract did not raise`);
};

if (dateFieldName("day", "no") !== null) {
  throw new Error("the subtag ladder: `no` must resolve to null (the package carries nb)");
}
if (relativeDate("day", -2, "en") !== null) {
  throw new Error("an offset the locale lacks an exact form for is a lookup miss");
}
loud(() => dateFieldName("decade", "en-US"), 'unknown date field "decade"');
loud(() => relativeTimePattern("day", "many-ish", "en-US"), "unknown plural category");
loud(() => relativeTimePattern("day", "1", "en-US", "now"), "unknown relative direction");
loud(() => relativeTimePattern("weekday", "1", "en-US"), 'no "one" future pattern');

if (checked < 2_900) throw new Error(`oracle coverage collapsed: ${checked}`);
console.log(`rhoella typescript date fields: ${checked} oracle cases match the reference`);
