/**
 * The date/time pattern engine shared by the MessageFormat 2 date
 * functions (`:date` `:time` `:datetime`) and the Fluent `DATETIME`
 * builtin (rhoella/rhoella#441): the port of the Ruby reference
 * `reference/ruby/rhoella/date_format.rb` — the CLDR pattern renderer,
 * the skeleton lookup over availableFormats and the Intl.DateTimeFormat
 * option subset (dateStyle/timeStyle, component skeletons, hour cycles,
 * fractional seconds, flexible day periods, UTC zone names).
 */
import { CldrError } from "./cldr.js";
import { asRecord } from "./number_format.js";
import { FunctionError } from "./errors.js";
import {
  calendarSymbols,
  datePattern,
  dateSkeleton,
  dayPeriod,
  numberSymbols,
  timeZoneName,
  timeZoneFormats,
} from "./index.js";

// ---- the date formatter -----------------------------------------------------

export type DateKind = "date" | "time" | "datetime";

export interface DateOpts {
  dateFields?: string;
  dateLength?: string;
  timePrecision?: string;
  timeZoneStyle?: string;
  hour12?: boolean;
  timeZone?: string;
  calendar?: string;
}

export interface Components {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  ms?: number;
}

export const DATE_FIELDS = ["weekday", "day-weekday", "month-day", "month-day-weekday", "year-month-day", "year-month-day-weekday"];
export const DATE_LENGTHS = ["long", "medium", "short"];
export const TIME_PRECISIONS = ["hour", "minute", "second"];

function dateSkeletonFor(fields: string, length: string): string {
  const table: Record<string, Record<string, string>> = {
    weekday: { long: "EEEE", medium: "E", short: "E" },
    "day-weekday": { long: "EEEEd", medium: "Ed", short: "Ed" },
    "month-day": { short: "Md", medium: "MMMd", long: "MMMMd" },
    "month-day-weekday": { short: "MEd", medium: "MMMEd", long: "MMMMd" },
    "year-month-day": { short: "yMd", medium: "yMMMd", long: "yMMMMd" },
    "year-month-day-weekday": { short: "yMEd", medium: "yMMMEd", long: "yMMMMEEEEd" },
  };
  return table[fields]?.[length] ?? "yMMMd";
}

function dateLengthOf(opts: DateOpts): string {
  const v = opts.dateLength;
  return v !== undefined && DATE_LENGTHS.includes(v) ? v : "medium";
}

function calendarSymbolsFor(locale: string): Record<string, unknown> {
  try {
    return calendarSymbols(locale) ?? calendarSymbols("en-US") ?? {};
  } catch {
    return {};
  }
}

function symAt(value: unknown, path: string[]): unknown {
  let cur: unknown = value;
  for (const key of path) {
    const rec = asRecord(cur);
    if (rec === null) return undefined;
    cur = rec[key];
  }
  return cur;
}

function symStr(symbols: Record<string, unknown>, path: string[], key: string): string | null {
  const v = symAt(symAt(symbols, path), [key]);
  return typeof v === "string" ? v : null;
}

function weekdayIndex(c: Components): number {
  // Zeller's congruence (0 = Sunday) for the proleptic gregorian date.
  let y = c.y;
  const m = c.mo;
  const d = c.d;
  if (m < 3) y -= 1;
  const k = ((y % 100) + 100) % 100;
  const j = Math.floor(y / 100);
  const mm = m < 3 ? m + 12 : m;
  const h = (d + Math.floor((13 * (mm + 1)) / 5) + k + Math.floor(k / 4) + Math.floor(j / 4) + 5 * j) % 7;
  return (((h % 7) + 7) % 7 + 6) % 7;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

export interface RenderOptions {
  hourCycle?: string;
  fractionalSecondDigits?: number;
}

function monthName(symbols: Record<string, unknown>, month: number, count: number): string | null {
  if (count <= 2) return null;
  const table = asRecord(asRecord(symbols["months"])?.["format"]) ?? {};
  const key = count >= 4 ? "wide" : "abbreviated";
  const named = asRecord(table[key])?.[String(month)];
  if (typeof named === "string") return named;
  const wide = asRecord(table["wide"])?.[String(month)];
  return typeof wide === "string" ? wide : null;
}

function weekdayName(symbols: Record<string, unknown>, c: Components, width: string): string {
  const key = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][weekdayIndex(c)];
  return symStr(symbols, ["days", "format", width], key) ?? "";
}

/** The 12/24-hour mapping per hour cycle (Fluent DATETIME): h11 is
 * 0-11, h12 is 1-12, h23 is 0-23, h24 is 1-24. */
function hourDigits(hour: number, count: number, cycle: string | undefined): string {
  let value: number;
  switch (cycle) {
    case "h11":
      value = hour % 12;
      break;
    case "h24":
      value = hour === 0 ? 24 : hour;
      break;
    case "h23":
      value = hour;
      break;
    default:
      value = hour % 12;
      if (value === 0) value = 12;
  }
  return pad(value, count);
}

function secondText(c: Components, count: number, locale?: string | null, options: RenderOptions = {}): string {
  const text = pad(c.s, count);
  const digits = options.fractionalSecondDigits;
  if (digits === undefined || digits === null) return text;
  const record = numberSymbols(locale || "en-US") as Record<string, unknown> | null;
  const sym = asRecord(record?.["symbols"]);
  const decimal = typeof sym?.["decimal"] === "string" ? (sym["decimal"] as string) : ".";
  return `${text}${decimal}${fractionalSecond(c, digits)}`;
}

/** Fractional seconds from the millisecond field (:ms, 0-999). */
function fractionalSecond(c: Components, count: number): string {
  const text = String((c.ms ?? 0) % 1000).padStart(3, "0");
  if (count <= 3) return text.slice(0, count);
  return text + "0".repeat(count - 3);
}

/** The day-period marker: "am"/"pm" for the hour cycle (h11: 0-10 am,
 * 11-23 pm; otherwise 0-11 am, 12-23 pm). */
function dayPeriodText(symbols: Record<string, unknown>, hour: number, cycle: string | undefined): string {
  const periods = asRecord(asRecord(symbols["dayPeriods"])?.["format"]) ?? {};
  const table = asRecord(periods["wide"]) ?? asRecord(periods["abbreviated"]) ?? {};
  const key = cycle === "h11" ? (hour < 11 ? "am" : "pm") : hour < 12 ? "am" : "pm";
  return typeof table[key] === "string" ? (table[key] as string) : "";
}

/** The flexible day period (pattern letter B): the locale's rule table
 * (day-period-rules.json) names the period ("afternoon1" …), and the
 * calendar symbols' wide table supplies its text. The sealed package
 * bakes only the wide table, so every requested width renders it. */
function flexibleDayPeriod(symbols: Record<string, unknown>, c: Components, locale?: string | null): string {
  const time = `${pad(c.h, 2)}:${pad(c.mi, 2)}`;
  let name: string;
  try {
    name = dayPeriod(time, locale || "en-US");
  } catch {
    name = c.h < 12 ? "am" : "pm";
  }
  const periods = asRecord(asRecord(symbols["dayPeriods"])?.["format"]) ?? {};
  const table = asRecord(periods["wide"]) ?? asRecord(periods["abbreviated"]) ?? {};
  const named = table[name];
  if (typeof named === "string") return named;
  const fallback = table[c.h < 12 ? "am" : "pm"];
  return typeof fallback === "string" ? fallback : "";
}

// ---- the UTC zone names (Fluent DATETIME timeZoneName and the z / v
// / O pattern letters) --------------------------------------------------------

/** The UTC zone whose names the Fluent DATETIME renders (the sealed
 * package carries zone names and the zone → metazone map, not
 * transition rules, so UTC is the one representable zone). */
const UTC_ZONE = "Etc/UTC";

function timeZoneNameText(locale: string | null | undefined, width: "short" | "long"): string {
  const loc = locale || "en-US";
  return (
    timeZoneName(UTC_ZONE, loc, width, "standard") ??
    timeZoneName(UTC_ZONE, "en-US", width, "standard") ??
    (width === "long" ? "Coordinated Universal Time" : "UTC")
  );
}

/** Generic names (pattern letter v / the *Generic timeZoneName
 * values): the package has no generic name for Etc/UTC, so the CLDR
 * offset form is the fallback (short "GMT+0", long "GMT+00:00"). */
function timeZoneGeneric(locale: string | null | undefined, width: "short" | "long"): string {
  const loc = locale || "en-US";
  return (
    timeZoneName(UTC_ZONE, loc, width, "generic") ??
    timeZoneName(UTC_ZONE, "en-US", width, "generic") ??
    timeZoneOffset(locale, width)
  );
}

/** The zero-offset GMT form built from the locale's time-zone
 * templates: gmt_format ("GMT{0}") over hour_format ("+HH:mm;-HH:mm")
 * — long zeroes every field ("GMT+00:00"), short collapses the hour
 * run to one zero and drops the minutes ("GMT+0"). */
function timeZoneOffset(locale: string | null | undefined, width: "short" | "long"): string {
  const loc = locale || "en-US";
  const formats = timeZoneFormats(loc) ?? timeZoneFormats("en-US") ?? {};
  const gmt = formats["gmt_format"] || "GMT{0}";
  const hourFormat = formats["hour_format"] || "+HH:mm;-HH:mm";
  const pos = hourFormat.split(";")[0] ?? "";
  let offset: string;
  if (width === "long") {
    offset = pos.replace(/H+/g, (run) => "0".repeat(run.length)).replace(/m+/g, (run) => "0".repeat(run.length));
  } else {
    const short = pos.replace(/[^HhKk]*[mM]+$/, "");
    offset = short.replace(/H+/g, "0");
  }
  return gmt.replaceAll("{0}", () => offset);
}

function dateField(
  letter: string,
  count: number,
  c: Components,
  symbols: Record<string, unknown>,
  locale?: string | null,
  options: RenderOptions = {},
): string {
  switch (letter) {
    case "y":
      return count === 2 ? pad(((c.y % 100) + 100) % 100, 2) : String(c.y);
    case "M":
    case "L":
      if (count <= 2) return pad(c.mo, count);
      return monthName(symbols, c.mo, count) ?? String(c.mo);
    case "d":
      return count >= 2 ? pad(c.d, 2) : String(c.d);
    case "E":
    case "e":
    case "c":
      return weekdayName(symbols, c, count >= 4 ? "wide" : "abbreviated");
    case "H":
      return hourDigits(c.h, count, options.hourCycle ?? "h23");
    case "h":
      return hourDigits(c.h, count, options.hourCycle ?? "h12");
    case "K":
      return pad(c.h % 12, count);
    case "k":
      return pad(c.h === 0 ? 24 : c.h, count);
    case "m":
      return pad(c.mi, count);
    case "s":
      return secondText(c, count, locale, options);
    case "S":
      return fractionalSecond(c, count);
    case "a":
      return dayPeriodText(symbols, c.h, options.hourCycle);
    case "B":
    case "b":
      return flexibleDayPeriod(symbols, c, locale);
    case "G": {
      const era = asRecord(symbols["eras"]) ?? {};
      const table =
        count === 5
          ? asRecord(era["narrow"]) ?? asRecord(era["abbreviated"]) ?? {}
          : count === 4
            ? asRecord(era["wide"]) ?? {}
            : asRecord(era["abbreviated"]) ?? {};
      return String(table[c.y < 0 ? "0" : "1"] ?? "");
    }
    case "Q":
    case "q": {
      const quarter = Math.floor((c.mo - 1) / 3) + 1;
      if (count <= 2) return String(quarter);
      return symStr(symbols, ["quarters", "abbreviated"], String(quarter)) ?? "";
    }
    case "z":
      return timeZoneNameText(locale, count >= 4 ? "long" : "short");
    case "v":
      return timeZoneGeneric(locale, count >= 4 ? "long" : "short");
    case "O":
      return timeZoneOffset(locale, count >= 4 ? "long" : "short");
    default:
      return "";
  }
}

function renderDatePattern(
  pattern: string,
  c: Components,
  symbols: Record<string, unknown>,
  locale?: string | null,
  options: RenderOptions = {},
): string {
  let out = "";
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "'") {
      if (pattern[i + 1] === "'") {
        out += "'";
        i += 2;
      } else {
        let j = i + 1;
        while (j < pattern.length && pattern[j] !== "'") {
          out += pattern[j];
          j += 1;
        }
        i = j + 1;
      }
    } else if (/[A-Za-z]/.test(ch)) {
      let j = i;
      while (j < pattern.length && pattern[j] === ch) j += 1;
      out += dateField(ch, j - i, c, symbols, locale, options);
      i = j;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function datePatternFor(locale: string, fields: string, length: string, kind: "date" | "datetime"): string {
  try {
    const skel = dateSkeleton(locale, dateSkeletonFor(fields, length));
    if (skel !== null) return skel;
  } catch {
    /* fall through */
  }
  try {
    const p = datePattern(locale, kind, length);
    if (p !== null) return p;
  } catch {
    /* fall through */
  }
  return "yMMMd";
}

function formatTime(components: Components, opts: DateOpts, locale: string, symbols: Record<string, unknown>): string {
  const precision = opts.timePrecision !== undefined && TIME_PRECISIONS.includes(opts.timePrecision) ? opts.timePrecision : "minute";
  const hour12 = opts.hour12;
  let skeleton: string;
  if (precision === "hour") skeleton = hour12 === false ? "H" : "h";
  else if (precision === "second") skeleton = hour12 === false ? "Hms" : "hms";
  else skeleton = hour12 === false ? "Hm" : "hm";
  let pattern: string | null = null;
  try {
    pattern = dateSkeleton(locale, skeleton);
  } catch {
    pattern = null;
  }
  if (pattern === null) {
    try {
      pattern = datePattern(locale, "time", "medium");
    } catch {
      pattern = null;
    }
  }
  return renderDatePattern(pattern ?? "h:mm a", components, symbols);
}

export function formatDate(components: Components, kind: DateKind, opts: DateOpts, locale: string): string {
  const symbols = calendarSymbolsFor(locale);
  const length = dateLengthOf(opts);
  const fields =
    opts.dateFields !== undefined && DATE_FIELDS.includes(opts.dateFields) ? opts.dateFields : "year-month-day";
  if (kind === "time") return formatTime(components, opts, locale, symbols);
  if (kind === "datetime") {
    let separator = "{1}, {0}";
    try {
      separator = datePattern(locale, "datetime", length) ?? separator;
    } catch {
      /* keep default */
    }
    const date = renderDatePattern(datePatternFor(locale, fields, length, "date"), components, symbols);
    const time = formatTime(components, opts, locale, symbols);
    return separator.replaceAll("{1}", date).replaceAll("{0}", time);
  }
  return renderDatePattern(datePatternFor(locale, fields, length, "date"), components, symbols);
}

export function parseIsoDate(text: string): Components | null {
  const m = /^(?!0000)(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|1[0-3]):[0-5]\d|14:00)?)?$/.exec(
    text,
  );
  if (m === null) return null;
  return {
    y: parseInt(m[1], 10),
    mo: parseInt(m[2], 10),
    d: parseInt(m[3], 10),
    h: m[4] !== undefined ? parseInt(m[4], 10) : 0,
    mi: m[5] !== undefined ? parseInt(m[5], 10) : 0,
    s: m[6] !== undefined ? parseInt(m[6], 10) : 0,
  };
}

// ---- the Fluent DATETIME contract (rhoella/rhoella#441) ------------------

/** The validated Fluent DATETIME options (the set
 * `DateTimeOptions` returns): dateStyle / timeStyle, the component
 * options, fractionalSecondDigits, dayPeriod, hourCycle and
 * timeZoneName. */
export interface IntlDateOpts {
  dateStyle?: string;
  timeStyle?: string;
  weekday?: string;
  era?: string;
  year?: string;
  month?: string;
  day?: string;
  hour?: string;
  minute?: string;
  second?: string;
  fractionalSecondDigits?: number;
  dayPeriod?: string;
  hourCycle?: string;
  timeZoneName?: string;
}

/** Render a UTC instant for the Fluent DATETIME builtin.
 *
 *   * dateStyle / timeStyle render the locale's CLDR date/time pattern
 *     for the style (date-formats artifacts); both together compose
 *     through the locale's datetime glue pattern for the date style
 *     ("{1}, {0}"; {1} date, {0} time).
 *   * Component options build a CLDR skeleton in canonical order
 *     (G y M E d B h/H m s), look it up in the locale's
 *     availableFormats (exact, then width-normalised, then en-US),
 *     adjust the matched pattern's field widths to the requested ones,
 *     and render it. A skeleton the package cannot express raises
 *     FunctionError (the DATETIME() fallback).
 *   * With no date/time option at all the shape is Intl's default:
 *     year, month and day numeric (skeleton "yMd").
 *   * timeZoneName appends the UTC zone text after the time part. */
export function formatIntl(components: Components, options: IntlDateOpts, locale: string): string {
  const symbols = calendarSymbolsFor(locale);
  if (options.dateStyle !== undefined || options.timeStyle !== undefined) {
    const date =
      options.dateStyle !== undefined
        ? renderDatePattern(stylePattern(locale, "date", options.dateStyle), components, symbols, locale, options)
        : null;
    const time =
      options.timeStyle !== undefined
        ? renderDatePattern(stylePattern(locale, "time", options.timeStyle), components, symbols, locale, options)
        : null;
    if (time === null) return date ?? "";
    if (date === null) return time;
    const glue = stylePattern(locale, "datetime", options.dateStyle || "short");
    return glue.replaceAll("{1}", () => date).replaceAll("{0}", () => time);
  }

  const skeleton = intlSkeleton(options, locale);
  const pattern = intlPattern(locale, skeleton);
  let text: string;
  if (pattern !== null) {
    text = renderDatePattern(adjustIntlPattern(pattern, options, locale), components, symbols, locale, options);
  } else {
    const split = intlSplitDatetime(components, options, locale, symbols);
    if (split === null) {
      throw new FunctionError(
        `DATETIME cannot express the requested options in locale ${JSON.stringify(locale)} ` +
          `(no ${JSON.stringify(skeleton)} skeleton)`,
      );
    }
    text = split;
  }
  if (options.timeZoneName !== undefined) {
    text = `${text} ${zoneText(locale, options.timeZoneName)}`;
  }
  return text;
}

/** The availableFormats skeletons are single-purpose (date "yMMMd" or
 * time "hms"); a component request mixing date and time fields has no
 * combined key. When that happens the date and time parts are looked
 * up as their own skeletons and joined through the locale's medium
 * datetime glue pattern ("{1}, {0}"; {1} date, {0} time) — null when
 * either half has no skeleton, so the caller falls back. */
function intlSplitDatetime(
  components: Components,
  options: IntlDateOpts,
  locale: string,
  symbols: Record<string, unknown>,
): string | null {
  const dateKeys: string[] = ["weekday", "era", "year", "month", "day"];
  const timeKeys: string[] = ["hour", "minute", "second", "dayPeriod"];
  if (!dateKeys.some((key) => (options as Record<string, unknown>)[key] !== undefined)) return null;
  if (!timeKeys.some((key) => (options as Record<string, unknown>)[key] !== undefined)) return null;

  const dateOptions: IntlDateOpts = {};
  const timeOptions: IntlDateOpts = {};
  for (const [key, value] of Object.entries(options) as [string, unknown][]) {
    if (value === undefined) continue;
    if (!timeKeys.includes(key) && key !== "timeZoneName" && key !== "fractionalSecondDigits") {
      (dateOptions as Record<string, unknown>)[key] = value;
    }
    if (!dateKeys.includes(key) && key !== "timeZoneName") {
      (timeOptions as Record<string, unknown>)[key] = value;
    }
  }
  const datePatternStr = intlPattern(locale, intlSkeleton(dateOptions, locale));
  if (datePatternStr === null) return null;
  if (timeOptions.fractionalSecondDigits !== undefined && timeOptions.second === undefined) return null;
  const timePatternStr = intlPattern(locale, intlSkeleton(timeOptions, locale));
  if (timePatternStr === null) return null;

  const dateText = renderDatePattern(adjustIntlPattern(datePatternStr, dateOptions, locale), components, symbols, locale, dateOptions);
  const timeText = renderDatePattern(adjustIntlPattern(timePatternStr, timeOptions, locale), components, symbols, locale, timeOptions);
  const glue = stylePattern(locale, "datetime", "medium");
  return glue.replaceAll("{1}", () => dateText).replaceAll("{0}", () => timeText);
}

function stylePattern(locale: string, kind: "date" | "time" | "datetime", style: string): string {
  const pattern = datePattern(locale, kind, style) ?? datePattern("en-US", kind, style);
  if (pattern === null || pattern === undefined) {
    throw new CldrError(`no baked ${kind} pattern for ${JSON.stringify(style)}`);
  }
  return pattern;
}

/** The lookup skeleton for the requested component options, in CLDR
 * skeleton order (G y M E d B h m s). The skeleton keys the
 * availableFormats map: numeric width variants share one key ("hm"
 * serves hour numeric and 2-digit alike — the width is applied to the
 * matched pattern by adjustIntlPattern), while month/weekday/era
 * encode their name style. The day-period B is kept here (skeleton
 * "Bh"/"Bhm"/"Bhms"); intlPattern drops it when the locale has no B
 * skeleton. */
function intlSkeleton(options: IntlDateOpts, locale: string): string {
  let skeleton = "";
  if (options.era !== undefined) skeleton += intlEra(options.era);
  if (options.year !== undefined) skeleton += "y";
  if (options.month !== undefined) skeleton += intlSkeletonMonth(options.month);
  if (options.weekday !== undefined) skeleton += intlWeekday(options.weekday);
  if (options.day !== undefined) skeleton += "d";
  if (options.dayPeriod !== undefined) skeleton += "B";
  if (options.hour !== undefined) skeleton += twelveHour(options, locale) ? "h" : "H";
  if (options.minute !== undefined) skeleton += "m";
  if (options.second !== undefined) skeleton += "s";
  return skeleton;
}

function intlEra(value: string): string {
  return value === "long" ? "GGGG" : value === "short" ? "G" : value === "narrow" ? "GGGGG" : "G";
}

/** The lookup skeleton's month letters: the numeric widths share "M"
 * ("yMd" serves numeric, 2-digit and mixed requests alike — the
 * requested width is applied to the matched pattern afterwards). */
function intlSkeletonMonth(value: string): string {
  switch (value) {
    case "long":
      return "MMMM";
    case "short":
    case "narrow":
      return "MMM";
    default:
      return "M";
  }
}

function intlMonth(value: string | undefined): string {
  switch (value) {
    case "2-digit":
      return "MM";
    case "long":
      return "MMMM";
    case "short":
    case "narrow":
      return "MMM";
    default:
      return "M";
  }
}

function intlWeekday(value: string): string {
  return value === "long" ? "EEEE" : "E";
}

function twelveHour(options: IntlDateOpts, locale: string): boolean {
  switch (options.hourCycle) {
    case "h11":
    case "h12":
      return true;
    case "h23":
    case "h24":
      return false;
    default:
      return defaultTwelveHour(locale);
  }
}

/** The locale's default hour cycle from its short time pattern: h/K is
 * 12-hour, H/k is 24-hour. */
function defaultTwelveHour(locale: string): boolean {
  let pattern = "";
  try {
    pattern = datePattern(locale, "time", "short") ?? datePattern(locale, "time", "medium") ?? "";
  } catch {
    pattern = "";
  }
  const scan = pattern.replace(/'[^']*'/g, "");
  return /[hK]/.test(scan);
}

/** The skeleton lookup: the skeleton itself, then width-normalised
 * variants (MMMM→MMM, EEEE→E, G-run→G, and the same with the
 * day-period B dropped — the am/pm skeleton), the locale first, then
 * en-US. */
function intlPattern(locale: string, skeleton: string): string | null {
  const variants: string[] = [skeleton];
  const norm = normalizeSkeleton(skeleton);
  if (norm !== skeleton) variants.push(norm);
  if (norm.includes("B")) {
    const without = norm.replaceAll("B", "");
    if (without !== "" && !variants.includes(without)) variants.push(without);
  }
  for (const loc of [...new Set([locale, "en-US"])]) {
    for (const variant of variants) {
      if (variant === "") continue;
      let pattern: string | null = null;
      try {
        pattern = dateSkeleton(loc, variant);
      } catch {
        pattern = null;
      }
      if (pattern !== null) return pattern;
    }
  }
  return null;
}

function normalizeSkeleton(skeleton: string): string {
  return skeleton
    .replace(/G{4,5}/g, "G")
    .replace(/M{4}(?!M)/g, "MMM")
    .replace(/E{4,5}/g, "E")
    .replace(/h{3,}/g, "hh")
    .replace(/H{3,}/g, "HH")
    .replace(/m{3,}/g, "mm")
    .replace(/s{3,}/g, "ss");
}

/** Apply the requested field widths to the matched skeleton pattern
 * (the pattern's literals, separators and day-period markers stay). */
function adjustIntlPattern(pattern: string, options: IntlDateOpts, locale: string): string {
  let out = "";
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "'") {
      if (pattern[i + 1] === "'") {
        out += "''";
        i += 2;
      } else {
        const found = pattern.indexOf("'", i + 1);
        const end = found < 0 ? pattern.length : found + 1;
        out += pattern.slice(i, end);
        i = end;
      }
    } else if (/[A-Za-z]/.test(ch)) {
      let j = i;
      while (j < pattern.length && pattern[j] === ch) j += 1;
      out += adjustField(ch, j - i, options, locale);
      i = j;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function adjustField(letter: string, count: number, options: IntlDateOpts, _locale: string): string {
  switch (letter) {
    case "y":
    case "Y":
      if (options.year === undefined) return String(count);
      return options.year === "2-digit" ? "yy" : "y";
    case "M":
    case "L":
      if (options.month === undefined) return letter.repeat(count);
      // A numeric-width pattern field is kept even for a name-width
      // request: ja/zh availableFormats map the name skeletons to the
      // same "y年M月d日" pattern (the month name there already carries
      // the 月 literal, and the wide name "1月" would double it).
      if (count < 3 && ["long", "short", "narrow"].includes(options.month)) return letter.repeat(count);
      return intlMonth(options.month);
    case "d":
      if (options.day === undefined) return "d".repeat(count);
      return options.day === "2-digit" ? "dd" : "d";
    case "E":
    case "e":
    case "c":
      if (options.weekday === undefined) return letter.repeat(count);
      return options.weekday === "long" ? "EEEE" : "E";
    case "G":
      if (options.era === undefined) return "G".repeat(count);
      return intlEra(options.era);
    case "h":
    case "H":
    case "K":
    case "k":
      // The skeleton's hour letter picks the family (h/K 12-hour, H/k
      // 24-hour); "2-digit" doubles it, "numeric" keeps the matched
      // pattern's width (Intl's rule: de "Hm" → "HH:mm" renders 05:04;
      // en "hm" → "h:mm a" renders 5:04 AM).
      if (options.hour === undefined) return letter.repeat(count);
      return options.hour === "2-digit" ? letter.repeat(2) : letter.repeat(count);
    case "m":
      if (options.minute === undefined) return "m".repeat(count);
      return options.minute === "2-digit" ? "mm" : "m".repeat(count);
    case "s":
      if (options.second === undefined) return "s".repeat(count);
      return options.second === "2-digit" ? "ss" : "s".repeat(count);
    default:
      return letter.repeat(count);
  }
}

function zoneText(locale: string, style: string): string {
  switch (style) {
    case "short":
      return timeZoneNameText(locale, "short");
    case "long":
      return timeZoneNameText(locale, "long");
    case "shortOffset":
      return timeZoneOffset(locale, "short");
    case "longOffset":
      return timeZoneOffset(locale, "long");
    case "shortGeneric":
      return timeZoneGeneric(locale, "short");
    case "longGeneric":
      return timeZoneGeneric(locale, "long");
    default:
      return "";
  }
}

/** An ISO-8601 date ("YYYY-MM-DD") or date-time
 * ("YYYY-MM-DDTHH:MM[:SS[.fff]][Z|±HH:MM]") as UTC components (an
 * explicit offset converts the instant to UTC); null for any other
 * shape. */
const ISO_INSTANT_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:(Z)|([+-])(\d{2}):(\d{2}))?)?$/;

function daysInMonth(year: number, month: number): number {
  if (month === 2 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) return 29;
  return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function parseIsoInstant(text: string): (Components & { ms: number }) | null {
  const m = ISO_INSTANT_RE.exec(text);
  if (m === null) return null;
  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  const hour = m[4] !== undefined ? Number.parseInt(m[4], 10) : 0;
  const minute = m[5] !== undefined ? Number.parseInt(m[5], 10) : 0;
  const second = m[6] !== undefined ? Number.parseInt(m[6], 10) : 0;
  if (!(year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month))) return null;
  if (!(hour <= 23 && minute <= 59 && second <= 59)) return null;

  let offset = 0;
  if (m[9] !== undefined) {
    const oh = Number.parseInt(m[10], 10);
    const om = Number.parseInt(m[11], 10);
    if (!(oh <= 23 && om <= 59)) return null;
    offset = oh * 3600 + om * 60;
    if (m[9] === "-") offset = -offset;
  }
  const ms = m[7] !== undefined ? Number.parseInt(m[7].slice(0, 3).padEnd(3, "0"), 10) : 0;
  const base = new Date(0);
  base.setUTCFullYear(year, month - 1, day);
  base.setUTCHours(hour, minute, second, 0);
  const instant = new Date(base.getTime() - offset * 1000);
  return {
    y: instant.getUTCFullYear(),
    mo: instant.getUTCMonth() + 1,
    d: instant.getUTCDate(),
    h: instant.getUTCHours(),
    mi: instant.getUTCMinutes(),
    s: instant.getUTCSeconds(),
    ms,
  };
}
