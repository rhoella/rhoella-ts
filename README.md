# rhoella-ts

The TypeScript port of [rhoella](https://github.com/rhoella/rhoella) —
a minimal Fluent (FTL) engine for Metanorma (from the Greek ῥοία: the
flow). The engine core (`src/index.ts`) has no platform APIs and is
wasm-deployable; Node filesystem loading lives in `src/node.ts`.
Conformance contract: the vendored `testsuite/` snapshots
rhoella/rhoella-testsuite at a pinned tag; CI re-verifies the
snapshot against the testsuite repo and runs the parity, conformance
and API-accessor suites.

    npm test

## The CLDR surface (optional data package)

rhoella carries the CLDR code — the sealed-package loader (lazy,
checksum-verified against the manifest sha256 seals), the RBNF
evaluator, the SPELLOUT/ORDINAL/LIST/NUMBER default registry and the
engine API:

    import {
      spellout, ordinal, list, pluralCategory, pluralRange, calendarSymbols,
      weekData, currencyFraction, calendarPreference, timeData,
      dayPeriod, dayPeriodRules, unitPreferences, unitPreference,
      parentLocale, collationParent,
      maximizeLocale, minimizeLocale,
      measurementData, canonicalLocale,
      numberingSystem, numberingSystems, defaultNumberingSystem, otherNumberingSystems,
      territoryContainment, territoryContains, territoryContainers,
      windowsZone, windowsZones, windowsZoneName,
      subdivisionContains, subdivisionContainer, subdivisionContainment,
      characterFallback, characterFallbacks,
      languageMatching, languageMatchDistance,
      grammaticalData, grammaticalFeatures, grammaticalDerivations, personListGender,
      emojiAnnotation, emojiAnnotations,
      bcp47Keyword, bcp47Keywords, subdivisionAlias, zoneAlias,
      personNames, personNameOrder, personNamePattern,
      localeKeywords, segmentations, sentenceSuppressions, unitGender, unitGrammaticalPattern,
      emojiDerivedAnnotation, emojiDerivedAnnotations,
      unitName, unitPattern, unitCompoundPattern, rbnfRulesets,
      currencyName, currencySymbol, currencyPattern, datePattern, dateSkeleton,
      dateFieldName, relativeDate, relativeTimePattern,
    } from "rhoella";

    spellout(42, { locale: "ja" });        // 四十二
    ordinal(1);                            // first
    list(["ISO", "IEC", "ITU"]);           // ISO, IEC, and ITU
    pluralCategory(1, "en-US");            // one
    pluralRange(1, 2, "ru");               // few — 1–2 дня (plural ranges)
    weekData("en-GB").first_day;           // mon — the week starts Monday (week data)
    currencyFraction("JPY").digits;        // 0 — zero fraction digits (currency fractions)
    calendarPreference("ja");              // ["gregorian", "japanese"] (calendar preference)
    timeData("en").preferred;              // "h" — the 12-hour cycle (time data)
    dayPeriod("15:00", "en");              // "afternoon1" (day-period rules)
    dayPeriod("12:00", "en");              // "noon" — the fixed at point
    unitPreference("length", "en");        // [{unit: "mile"}, {unit: "foot"}, {unit: "inch"}]
    unitPreference("length", "en", "road");  // mile >= 0.5, foot >= 100, ...
    parentLocale("en-AU");                 // "en-001" (the CLDR parent override)
    collationParent("yue");                // "zh-Hant" (collation component)
    maximizeLocale("zh-TW");               // "zh-Hant-TW" (likely subtags)
    minimizeLocale("zh-Hant-TW");          // "zh-TW"
    measurementData("en-GB").measurement_system;  // "UK" (measurement system)
    measurementData("en-CA").paper_size;          // "US-Letter"
    canonicalLocale("iw");                 // "he" (locale aliases)
    numberingSystem("arab").digits;        // "٠١٢٣٤٥٦٧٨٩" (numbering systems)
    defaultNumberingSystem("bn");          // "beng"
    otherNumberingSystems("zh").finance;   // "hansfin"
    territoryContainment("001").contains;  // ["019", "002", ...] (territory containment)
    territoryContains("021");              // ["BM", "CA", "GL", "PM", "US"]
    territoryContainers("US");             // ["021", "UN"]
    windowsZone("Eastern Standard Time", "CA");  // ["America/Toronto", "America/Iqaluit"]
    windowsZoneName("America/New_York");   // "Eastern Standard Time"
    subdivisionContains("GB");             // ["gbeng", "gbnir", "gbsct", "gbwls"]
    subdivisionContainer("usak");          // "US"
    characterFallback("U+2015");           // ["—", "-"]
    characterFallbacks()["U+00AD"];        // ["-"]
    languageMatchDistance("en-AU", "en-GB");  // 3 (language matching)
    languageMatchDistance("en-US", "en-GB");  // 5
    languageMatching().language_match.length; // 381
    grammaticalFeatures("de").grammatical_case.length;  // 4 (grammatical features)
    grammaticalFeatures("ru").units.grammatical_case.length;  // 6
    grammaticalDerivations("de").derive_compound.gender.times;  // "1"
    personListGender("es");                // "maleTaints"
    grammaticalData().locales.en;          // {}
    emojiAnnotation("😀").tts;             // ["grinning face"] (emoji annotations)
    emojiAnnotation("😀", "en-AU");        // the en fallback (😀 is not in the en-AU override)
    emojiAnnotations("en");                // the 1,975-entry map
    emojiAnnotations("en-AU");             // the 310-entry partial override map
    bcp47Keyword("ca").values.gregory.alias;  // "gregorian" (BCP 47 keywords)
    subdivisionAlias("cn11");              // {replacement: "cnbj", reason: "deprecated"}
    zoneAlias("Africa/Timbuktu");          // {replacement: "Africa/Bamako", ...}
    personNameOrder("ja");                 // "surnameFirst" (person names)
    personNamePattern("en");               // "{given-informal} {surname}"
    localeKeywords("de-u-co-phonebk");     // { co: "phonebk" } (BCP 47 -u- keywords)
    sentenceSuppressions("en").length;     // 151 (SentenceBreak suppressions)
    unitGender("length-kilometer", "de");  // "masculine"
    unitGrammaticalPattern("length-kilometer", "other", "dative", "de");  // "{0} Kilometern"
    emojiDerivedAnnotation("👋🏻").tts;      // ["waving hand: light skin tone"]
    calendarSymbols("en");                 // months / days / dayPeriods
    calendarSymbols("en", "hebrew");       // non-gregorian calendar tables
    timeZoneName("America/New_York");      // Eastern Time (time zone names)
    unitName("length-kilometer", "de");    // Kilometer
    unitPattern("length-kilometer", 3, "de");   // {0} Kilometer
    unitCompoundPattern("per", null, "de");     // {0} pro {1}
    rbnfRulesets("de").rulesets.length;    // 50 — the discovery surface
    spellout(42, { locale: "de", ruleset: "spellout-cardinal-feminine" });
                                           // zwei­und­vierzig
    currencyName("USD", "fr");              // dollar des États-Unis
    currencySymbol("USD", "fr");            // $US
    currencyPattern("USD", 1, "fr");        // {0} dollar des États-Unis
    datePattern("fr", "date", "long");      // d MMMM y
    dateSkeleton("en", "yMd");              // M/d/y
    dateFieldName("day", "fr");             // jour
    relativeDate("day", -1, "fr");          // hier
    relativeTimePattern("day", 2, "fr", "past");  // il y a {0} jours

The DATA is not bundled: it lives in the optional
[rhoella-cldr](https://github.com/rhoella/rhoella-cldr) package. Attach
it in one of three ways (checked in this order):

1. an explicit directory — `useNodeCldrData("<dir>")` from
   `rhoella/node` (the rhoella-cldr layout: manifest.json +
   artifacts);
2. the `RHOELLA_CLDR_DATA` environment variable pointing at such a
   directory;
3. the installed `rhoella-cldr` npm package (discovered through node
   package resolution).

Without data the locale functions raise the named `CldrError`
(`npm install rhoella-cldr`); the core Fluent functions are
unaffected. Every load verifies the artifact seals; a corrupted copy
fails loudly with a checksum mismatch instead of serving wrong locale
data.

### Context architecture

Module state lives in exactly two layers (owner ruling 2026-12-23):
**Data** (`src/data.ts`) is global read-only content — the attached
reader, the manifest, the parsed artifacts, the verified punctuation
profiles and the derived locale indexes, frozen and shared by identity
across calls; **Context** (`src/context.ts`) is the state compiled FROM
the data — the RBNF rule groups — an explicit layer of its own. A source
change (`useCldrData` / `useNodeCldrData` / `clearCldrData`) resets both
layers together. Engine flags (the native-surface handle and the parser's
re-entrancy flag) are the only other module state, classified by comment.

## WebAssembly

The same Rust core also compiles to WebAssembly with wasm-bindgen for
browsers and edge runtimes, shipped inside this package as the
`rhoella/wasm` export (`crates/wasm` is the source; `prepack` builds it
to `dist/wasm`): Fluent bundles (`WasmBundle`), MessageFormat 2
(`mf2_format`), the CLDR data seam (`set_cldr_manifest` /
`add_cldr_artifact` — the sealed package from host strings,
checksum-verified) and the CLDR locale surface over it (rhoella-ts#109:
`plural_category`, `list`, `display_name`, `number_format`,
`date_pattern`, `unit_name`, `currency_symbol`, `collation_compare` and
the rest of the `rhoella::cldr_data` functions — the full export list is
in `crates/wasm/README.md`). `rhoella/wasm-cldr` is the verified browser
loader beside it: it fetches only the artifacts the named locales and
families need, WebCrypto-verifies each against the manifest seal, and
registers it — lazy per locale; a mismatch throws `CldrSealError`.
`scripts/build-cldr-subset.mjs` builds a small sealed locale subset (the
manifest plus the selected artifacts) for a demo page.

    import init, * as wasm from "rhoella/wasm";
    import { WasmCldrLoader } from "rhoella/wasm-cldr";
    await init();
    const loader = await WasmCldrLoader.create({ wasm, baseUrl: "/cldr/" });
    await loader.load(["en-US", "ja"], ["plural", "list", "number"]);
    wasm.plural_category("1", "en-US"); // "one"

    wasm-pack build crates/wasm --target web   # or --target nodejs
    node crates/wasm/test.cjs
    node --experimental-strip-types --import tsx test_wasm_cldr.ts   # the CLDR parity oracle
    node scripts/build-cldr-subset.mjs --source fixtures/cldr --out <dir> \
      --locales en,ja --families units,display-names --roots plural-rules.json,list-patterns.json
