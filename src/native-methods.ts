/**
 * The addon's method names for the CLDR surfaces whose host exports
 * route native (index.ts looks these up by these names). The napi
 * macro renames snake_case to camelCase, so the name and the guard
 * can drift apart — and a drifted guard misses, silently running the
 * pure reader (the 0.3.15 units routing defect). The parity test
 * asserts each is a function on the built addon.
 *
 * This module is deliberately separate from the napi loader: the
 * browser build stubs the loader (scripts/native.browser-stub.js) and
 * must still carry the table.
 */
export const NATIVE_CLDR_METHODS = {
  currencyName: "cldrCurrencyName",
  dateFieldName: "cldrDateFieldName",
  relativeDate: "cldrRelativeDate",
  relativeTimePattern: "cldrRelativeTimePattern",
  datePattern: "cldrDatePattern",
  dateSkeleton: "cldrDateSkeleton",
  dateIntervalPatterns: "cldrDateIntervalPatterns",
  dateIntervalPattern: "cldrDateIntervalPattern",
  intervalFormatFallback: "cldrIntervalFormatFallback",
  currencySymbol: "cldrCurrencySymbol",
  currencyPattern: "cldrCurrencyPattern",
  delimiters: "cldrDelimiters",
  codePattern: "cldrCodePattern",
  rbnfRulesets: "cldrRbnfRulesets",
  unitName: "cldrUnitName",
  unitPattern: "cldrUnitPattern",
  unitCompoundPattern: "cldrUnitCompoundPattern",
  unitSequence: "cldrUnitSequence",
  durationPattern: "cldrDurationPattern",
  coordinateUnitName: "cldrCoordinateUnitName",
  coordinateUnitPattern: "cldrCoordinateUnitPattern",
  timeZoneName: "cldrTimeZoneName",
  timeZoneExemplarCity: "cldrTimeZoneExemplarCity",
  metazoneName: "cldrMetazoneName",
  timeZoneFormats: "cldrTimeZoneFormats",
  timeZoneMetazone: "cldrTimeZoneMetazone",
  pluralRange: "cldrPluralRange",
  weekData: "cldrWeekData",
  measurementData: "cldrMeasurementData",
  canonicalLocale: "cldrCanonicalLocale",
  numberingSystem: "cldrNumberingSystem",
  numberingSystems: "cldrNumberingSystems",
  defaultNumberingSystem: "cldrDefaultNumberingSystem",
  otherNumberingSystems: "cldrOtherNumberingSystems",
  territoryContainment: "cldrTerritoryContainment",
  territoryContains: "cldrTerritoryContains",
  territoryContainers: "cldrTerritoryContainers",
  windowsZone: "cldrWindowsZone",
  windowsZones: "cldrWindowsZones",
  windowsZoneName: "cldrWindowsZoneName",
  subdivisionContains: "cldrSubdivisionContains",
  subdivisionContainer: "cldrSubdivisionContainer",
  subdivisionContainment: "cldrSubdivisionContainment",
  characterFallback: "cldrCharacterFallback",
  characterFallbacks: "cldrCharacterFallbacks",
  languageMatching: "cldrLanguageMatching",
  languageMatchDistance: "cldrLanguageMatchDistance",
  currencyFraction: "cldrCurrencyFraction",
  calendarPreference: "cldrCalendarPreference",
  timeData: "cldrTimeData",
  dayPeriodRules: "cldrDayPeriodRules",
  dayPeriod: "cldrDayPeriod",
  unitPreferences: "cldrUnitPreferences",
  unitPreference: "cldrUnitPreference",
  parentLocale: "cldrParentLocale",
  collationParent: "cldrCollationParent",
  maximizeLocale: "cldrMaximizeLocale",
  minimizeLocale: "cldrMinimizeLocale",
} as const;
