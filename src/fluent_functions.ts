/**
 * The Fluent default-function contract (rhoella/rhoella#441): the
 * argument validation and data wiring of the NUMBER and DATETIME
 * builtins — the port of `Rhoella::Functions.number` / `.datetime` in
 * the Ruby reference (`reference/ruby/rhoella.rb`) over the shared
 * engines in number_format.ts and date_format.ts.
 *
 * Unknown option NAMES are ignored (Fluent's contract); a bad value
 * for a known option raises FunctionError (the `NUMBER()` /
 * `DATETIME()` fallback). A locale, currency or unit the sealed
 * package does not carry raises CldrError (loud, never silently
 * en-US) — the one exception is a currency SYMBOL lookup, which CLDR
 * falls back to the ISO code.
 */
import { Cldr, CldrError } from "./cldr.js";
import { FunctionError } from "./errors.js";
import { formatIntl, parseIsoInstant, type IntlDateOpts } from "./date_format.js";
import {
  fluentFormat,
  fluentNumberData,
  type FluentCompactDisplay,
  type FluentNotation,
  type FluentNumberOptions,
  type FluentUnitDisplay,
} from "./number_format.js";

const NUMBER_SIGNS: Record<string, "auto" | "always" | "never" | "exceptZero"> = {
  auto: "auto",
  always: "always",
  never: "never",
  exceptZero: "exceptZero",
};
const NUMBER_NOTATIONS: Record<string, FluentNotation> = {
  standard: "standard",
  scientific: "scientific",
  engineering: "engineering",
  compact: "compact",
};
const NUMBER_COMPACT_DISPLAYS: Record<string, FluentCompactDisplay> = { short: "short", long: "long" };
const NUMBER_STYLES: Record<string, "decimal" | "percent" | "currency" | "unit"> = {
  decimal: "decimal",
  percent: "percent",
  currency: "currency",
  unit: "unit",
};
const NUMBER_CURRENCY_DISPLAYS: Record<string, "symbol" | "narrowSymbol" | "code" | "name"> = {
  symbol: "symbol",
  narrowSymbol: "narrowSymbol",
  code: "code",
  name: "name",
};
const NUMBER_UNIT_DISPLAYS: Record<string, FluentUnitDisplay> = { short: "short", long: "long", narrow: "narrow" };
const NUMBER_USE_GROUPING: Record<string, "auto" | "always" | "never" | "min2"> = {
  auto: "auto",
  always: "always",
  true: "always",
  never: "never",
  false: "never",
  min2: "min2",
};

const DATETIME_STYLES = ["full", "long", "medium", "short"];
const DATETIME_COMPONENT_VALUES: Record<string, string[]> = {
  weekday: ["long", "short", "narrow"],
  era: ["long", "short", "narrow"],
  year: ["numeric", "2-digit"],
  month: ["numeric", "2-digit", "long", "short", "narrow"],
  day: ["numeric", "2-digit"],
  hour: ["numeric", "2-digit"],
  minute: ["numeric", "2-digit"],
  second: ["numeric", "2-digit"],
};
const DATETIME_HOUR_CYCLES = ["h11", "h12", "h23", "h24"];
const DATETIME_DAY_PERIODS = ["narrow", "short", "long"];
const DATETIME_TIME_ZONE_NAMES = ["short", "long", "shortOffset", "longOffset", "shortGeneric", "longGeneric"];
const DATETIME_TIME_ZONES = ["UTC", "Etc/UTC"];

function numberOption<T extends string>(
  named: Record<string, string>,
  name: string,
  map: Record<string, T>,
  fallback: T,
): T {
  const raw = named[name];
  if (raw === undefined || raw === null) return fallback;
  const text = String(raw);
  if (Object.prototype.hasOwnProperty.call(map, text)) return map[text];
  throw new FunctionError(
    `NUMBER option ${name} does not accept ${JSON.stringify(text)} ` +
      `(expected one of: ${Object.keys(map).join(", ")})`,
  );
}

function numberDigitOption(named: Record<string, string>, name: string): number | undefined {
  const raw = named[name];
  if (raw === undefined || raw === null) return undefined;
  const text = String(raw).trim();
  if (/^\d+$/.test(text)) return Number.parseInt(text, 10);
  throw new FunctionError(`NUMBER option ${name} expects a non-negative integer, got ${JSON.stringify(String(raw))}`);
}

function numberOptions(named: Record<string, string>): FluentNumberOptions {
  const style = numberOption(named, "style", NUMBER_STYLES, "decimal");
  let currency: string | undefined;
  let unit: string | undefined;
  if (style === "currency") {
    const raw = String(named["currency"] ?? "");
    if (!/^[A-Za-z]{3}$/.test(raw)) {
      throw new FunctionError(
        `NUMBER style currency needs the currency option (a 3-letter ISO 4217 code), ` +
          `got ${JSON.stringify(named["currency"] ?? null)}`,
      );
    }
    currency = raw.toUpperCase();
  }
  if (style === "unit") {
    const raw = String(named["unit"] ?? "");
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(raw)) {
      throw new FunctionError(
        `NUMBER style unit needs the unit option (a CLDR unit identifier), ` +
          `got ${JSON.stringify(named["unit"] ?? null)}`,
      );
    }
    unit = raw;
  }
  const ns = named["numberingSystem"];
  const options: FluentNumberOptions = {
    fluentStyle: style,
    style: style === "unit" ? "decimal" : style,
    notation: numberOption(named, "notation", NUMBER_NOTATIONS, "standard"),
    compactDisplay: numberOption(named, "compactDisplay", NUMBER_COMPACT_DISPLAYS, "short"),
    signDisplay: numberOption(named, "signDisplay", NUMBER_SIGNS, "auto"),
    useGrouping: numberOption(named, "useGrouping", NUMBER_USE_GROUPING, "auto"),
    currency,
    currencyDisplay: numberOption(named, "currencyDisplay", NUMBER_CURRENCY_DISPLAYS, "symbol"),
    unit,
    unitDisplay: numberOption(named, "unitDisplay", NUMBER_UNIT_DISPLAYS, "short"),
    minimumIntegerDigits: numberDigitOption(named, "minimumIntegerDigits"),
    minimumFractionDigits: numberDigitOption(named, "minimumFractionDigits"),
    maximumFractionDigits: numberDigitOption(named, "maximumFractionDigits"),
    minimumSignificantDigits: numberDigitOption(named, "minimumSignificantDigits"),
    maximumSignificantDigits: numberDigitOption(named, "maximumSignificantDigits"),
  };
  if (ns !== undefined) options.numberingSystem = String(ns);
  if (named["locale"] !== undefined) {
    options.locale = String(named["locale"]);
  }
  return options;
}

/** NUMBER: the Fluent NUMBER builtin over the sealed CLDR package —
 * decimal-string math with the Intl.NumberFormat option subset Fluent
 * carries (locale, minimumIntegerDigits, minimumFractionDigits,
 * maximumFractionDigits, useGrouping, signDisplay, notation,
 * compactDisplay, style + currency / currencyDisplay, unit +
 * unitDisplay, minimumSignificantDigits, maximumSignificantDigits,
 * numberingSystem). */
export function fluentNumber(value: string, named: Record<string, string>): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (m === null) {
    throw new FunctionError(`NUMBER expects a number, got ${JSON.stringify(value)}`);
  }
  const options = numberOptions(named);
  const data = fluentNumberData(named["locale"], options);
  const frac = m[3] ?? "";
  const n = BigInt(m[2] + frac);
  const negative = m[1] === "-" && n !== 0n;
  const negativeZero = m[1] === "-" && n === 0n;
  return fluentFormat({ n, e: -frac.length, negative }, options, data, negativeZero);
}

function datetimeEnum(named: Record<string, string>, name: string, allowed: string[]): string | undefined {
  const raw = named[name];
  if (raw === undefined || raw === null) return undefined;
  const text = String(raw);
  if (allowed.includes(text)) return text;
  throw new FunctionError(
    `DATETIME option ${name} does not accept ${JSON.stringify(text)} (expected one of: ${allowed.join(", ")})`,
  );
}

function datetimeOptions(named: Record<string, string>): IntlDateOpts {
  const options: IntlDateOpts = {};
  const dateStyle = datetimeEnum(named, "dateStyle", DATETIME_STYLES);
  const timeStyle = datetimeEnum(named, "timeStyle", DATETIME_STYLES);
  for (const [name, allowed] of Object.entries(DATETIME_COMPONENT_VALUES)) {
    const value = datetimeEnum(named, name, allowed);
    if (value !== undefined) (options as Record<string, unknown>)[name] = value;
  }
  const fsd = named["fractionalSecondDigits"];
  if (fsd !== undefined && fsd !== null) {
    const text = String(fsd);
    if (!["1", "2", "3"].includes(text)) {
      throw new FunctionError(
        `DATETIME option fractionalSecondDigits does not accept ${JSON.stringify(text)} (expected one of: 1, 2, 3)`,
      );
    }
    options.fractionalSecondDigits = Number.parseInt(text, 10);
  }
  const dp = datetimeEnum(named, "dayPeriod", DATETIME_DAY_PERIODS);
  if (dp !== undefined) options.dayPeriod = dp;
  const tzn = datetimeEnum(named, "timeZoneName", DATETIME_TIME_ZONE_NAMES);
  if (tzn !== undefined) options.timeZoneName = tzn;
  const tz = named["timeZone"];
  if (tz !== undefined && tz !== null) {
    if (!DATETIME_TIME_ZONES.includes(String(tz))) {
      throw new FunctionError(
        `DATETIME timeZone only supports UTC (the sealed package carries no zone transitions), ` +
          `got ${JSON.stringify(String(tz))}`,
      );
    }
  }
  const h12 = named["hour12"];
  if (h12 !== undefined && h12 !== null) {
    switch (String(h12)) {
      case "true":
      case "1":
        options.hourCycle = "h12";
        break;
      case "false":
      case "0":
        options.hourCycle = "h23";
        break;
      default:
        throw new FunctionError(
          `DATETIME option hour12 does not accept ${JSON.stringify(String(h12))} (expected true or false)`,
        );
    }
  } else {
    const hc = datetimeEnum(named, "hourCycle", DATETIME_HOUR_CYCLES);
    if (hc !== undefined) options.hourCycle = hc;
  }

  const componentNames = [
    ...Object.keys(DATETIME_COMPONENT_VALUES),
    "fractionalSecondDigits",
    "dayPeriod",
    "hour12",
    "hourCycle",
    "timeZoneName",
  ];
  const componentUsed = componentNames.some((name) => Object.prototype.hasOwnProperty.call(named, name));
  if (dateStyle !== undefined || timeStyle !== undefined) {
    if (componentUsed) {
      throw new FunctionError("DATETIME dateStyle/timeStyle cannot combine with component options");
    }
    if (dateStyle !== undefined) options.dateStyle = dateStyle;
    if (timeStyle !== undefined) options.timeStyle = timeStyle;
    return options;
  }

  if (options.fractionalSecondDigits !== undefined && options.second === undefined) {
    throw new FunctionError("DATETIME fractionalSecondDigits needs the second option");
  }
  if (options.dayPeriod !== undefined && options.hour === undefined) {
    throw new FunctionError("DATETIME dayPeriod needs the hour option");
  }
  if (
    options.timeZoneName !== undefined &&
    options.hour === undefined &&
    options.minute === undefined &&
    options.second === undefined
  ) {
    throw new FunctionError("DATETIME timeZoneName needs a time component (hour, minute or second)");
  }
  if (
    [options.weekday, options.era, options.year, options.month, options.day, options.hour, options.minute, options.second].every(
      (v) => v === undefined,
    )
  ) {
    // Intl's default: year, month and day numeric (skeleton "yMd").
    options.year = "numeric";
    options.month = "numeric";
    options.day = "numeric";
  }
  return options;
}

/** DATETIME: the Fluent DATETIME builtin over the sealed CLDR date
 * patterns/skeletons and calendar symbols — `DATETIME("2026-12-30",
 * dateStyle: "medium")` / `DATETIME($ts, year: "numeric", month:
 * "long", day: "numeric")` / `DATETIME($ts, timeStyle: "short",
 * timeZone: "UTC")`. */
export function fluentDatetime(value: string, named: Record<string, string>): string {
  const components = parseIsoInstant(value.trim());
  if (components === null) {
    throw new FunctionError(`DATETIME expects an ISO-8601 date or date-time, got ${JSON.stringify(value)}`);
  }
  const options = datetimeOptions(named);
  const locale = named["locale"] ?? "en-US";
  if (Cldr.calendarSymbols(locale) === null) {
    throw new CldrError(
      `no baked calendar symbols for locale ${JSON.stringify(locale)} ` +
        `(package carries: ${Cldr.locales().join(", ")})`,
    );
  }
  return formatIntl(components, options, locale);
}
