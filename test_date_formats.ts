/**
 * The date/time format patterns: the pure readers and the native lane
 * must match the Ruby reference exactly across the oracle cases — the
 * twelve standard patterns (date/time/datetime × full/long/medium/
 * short; a datetime pattern composes date and time through {1}/{0},
 * which stay the host's to fill) and the availableFormats skeleton
 * lookups, with the subtag-ladder fallback (null for a locale the
 * package lacks). Run from the repository root: npm test
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { datePattern, dateSkeleton, CldrError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Case {
  kind: "pattern" | "skeleton";
  locale: string;
  want: string | null;
  date_kind?: string;
  width?: string;
  skeleton?: string;
}

const oracle = JSON.parse(
  fs.readFileSync(path.join(ROOT, "fixtures", "cldr", "date-formats-oracle.json"), "utf8"),
) as { cldr_release: string; cases: Case[] };

let checked = 0;
for (const c of oracle.cases) {
  let got: string | null;
  try {
    if (c.kind === "pattern") {
      got = datePattern(c.locale, c.date_kind, c.width);
    } else {
      got = dateSkeleton(c.locale, c.skeleton as string);
    }
  } catch (e) {
    if (!(e instanceof CldrError)) throw e;
    throw new Error(`${c.kind} ${c.locale} raised on a value case: ${e.message}`);
  }
  if (got !== c.want) {
    throw new Error(
      `${c.kind} ${c.locale}/${c.date_kind ?? c.skeleton}/${c.width ?? ""}: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(got)}`,
    );
  }
  checked += 1;
}

// The loud contract: an unknown kind or width; and the subtag ladder
// (no → null — the package carries nb).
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

if (datePattern("no") !== null) {
  throw new Error("the subtag ladder: `no` must resolve to null (the package carries nb)");
}
if (dateSkeleton("xx", "yMd") !== null) {
  throw new Error("the subtag ladder: xx must resolve to null");
}
if (dateSkeleton("en", "no-such-skeleton") !== null) {
  throw new Error("a skeleton the locale lacks is a lookup miss, not an error");
}
loud(() => datePattern("en-US", "week"), 'unknown date kind "week"');
loud(() => datePattern("en-US", "date", "tiny"), 'unknown date format "tiny"');

if (checked < 600) throw new Error(`oracle coverage collapsed: ${checked}`);
console.log(`rhoella typescript date formats: ${checked} oracle cases match the reference`);
