# rhoella-ts

[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/rhoella/rhoella-ts/badge)](https://scorecard.dev/viewer/?uri=github.com/rhoella/rhoella-ts)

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
evaluator, the SPELLOUT/ORDINAL/LIST/NUMBER/DATETIME default registry
(NUMBER carries the Intl.NumberFormat option subset Fluent specifies —
notation, compactDisplay, signDisplay, style + currency/percent/unit,
significant digits, numberingSystem — and DATETIME the Fluent date and
time options over the sealed date patterns/skeletons and calendar
symbols), the Unicode text segmentation surfaces (UAX #29 grapheme,
word and sentence boundaries and UAX #14 line-break opportunities over
the sealed CLDR segmentation rules and UCD property tables — the rules
carry the Unicode 18.0.0 final GB9c revision
`\p{InCB=Linker} \p{InCB=Extend}* × \p{InCB=Consonant}`, which
overrides CLDR 49.1's pre-revision grapheme rule 9.3 —
`graphemeBoundaries`, `wordBoundaries`, `sentenceBoundaries`,
`lineBreakOpportunities`, `segment`; boundaries are Unicode code point
offsets), the CLDR transforms (rule-driven transliteration over the
sealed transform rules — `transforms`, `transformLookup`,
`transliterate`; 285 of the 380 baked CLDR transforms are supported,
including `Any-Title`/`Title`, the UnicodeSet string elements `{abc}`,
`\xHH` escapes and the width inverse — the rest chain to transforms the
package does not carry) and unit conversion over the sealed conversion tables
and locale preferences (`convertUnit`, `convertUnitToParts`,
`convertUnitToPreferred`, `unitQuantity`) and the engine API:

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
      graphemeBoundaries, wordBoundaries, sentenceBoundaries, lineBreakOpportunities, segment,
      transforms, transformLookup, transliterate,
      convertUnit, convertUnitToParts, convertUnitToPreferred, unitQuantity,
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
    graphemeBoundaries("👨‍👩‍👧‍👦a");            // [0, 7, 8] — code point offsets
    wordBoundaries("これはテストです", "ja");    // [0, 3, 6, 8] (the ja word rules)
    lineBreakOpportunities("中文，标点。测试");  // [1, 3, 4, 6, 7, 8]
    segment("Hello, world!", "word")[0];    // "Hello"
    transliterate("Привет мир", "Cyrillic-Latin");  // Privet mir
    transformLookup("Latin-Cyrillic");      // { transform: "Cyrillic-Latin", direction: "backward", supported: true }
    convertUnit("1", "acre", "square-meter");       // 4046.8564224
    convertUnitToParts("1.88", "meter", "foot-and-inch");
                                            // [{ unit: "foot", value: "6" }, { unit: "inch", value: "2.01574803149606" }]
    convertUnitToPreferred("5", "kilometer", { locale: "en-US" }).unit;  // mile
    unitQuantity("kilometer-per-hour");     // speed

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

## MessageFormat 2 — the `Intl.MessageFormat`-shaped adapter

The engine implements the full Unicode MessageFormat 2 specification
(`mf2Format`, `mf2FormatParts`, the default function registry, the
Default Bidi Strategy — the official unicode-org suite passes 462/462,
`test_mf2_suite.ts`). `rhoella/intl-messageformat` is a separate entry
point with the shape of the TC39 `Intl.MessageFormat` proposal and the
`messageformat` 4.x polyfill-adjacent API (locales first, source
second), for code already written against that shape:

```ts
import { MessageFormat } from "rhoella/intl-messageformat";

const mf = new MessageFormat("en", "Hello {$name}!");
mf.format({ name: "world" });        // "Hello \u2068world\u2069!" (compatibility isolation)
mf.formatToParts({ name: "world" }); // text / bidiIsolation / string parts
mf.resolvedOptions();                // { locales, bidiIsolation, dir, functions, localeMatcher }
```

- `new MessageFormat(locales, source, options)` — `locales` is a string
  or list (the first entry is used; empty/undefined → `en-US`); `source`
  is the MF2 source string, parsed and validated in the constructor —
  syntax errors throw `Mf2SyntaxError`, data-model errors throw
  `Mf2DataModelError` (`.type` set).
- `format(values?, onError?)` / `formatToParts(values?, onError?)` —
  recoverable errors go to `onError` as `MessageFormatError` (`type` +
  `message`) with the expression's fallback rendered; without a handler
  a `console.warn` is issued. Parts carry rhoella's MF2 part fields
  (`type`, `value`, `locale`, `options`), and markup parts gain the
  proposal's `source` key (`#name`, `#name /`, `/name`).
- Options: `bidiIsolation: "compatibility"` (default — rhoella's Default
  Bidi Strategy) | `"none"` (`"default"` accepted as an alias);
  `functions` in rhoella's host-handler contract (`Mf2HostHandler`
  `resolve` objects or legacy `RhoellaFunction`s — not the proposal's
  `MessageFunction` shape); `dir` and `localeMatcher` are reported by
  `resolvedOptions()`.
- Known limits: `source` must be an MF2 source string (no `MessageData`
  objects); the message direction is derived from the first locale's
  script (a `dir` option does not reorient the engine); value parts
  carry no proposal `source` key.

`test_intl_messageformat.ts` pins the API shape and runs the official
suite (462/462) through this entry point. Migration: existing
`Intl.MessageFormat` call sites can switch their import to
`rhoella/intl-messageformat` with no call-site change; new code can
also call `mf2Format` / `mf2FormatParts` directly (the same engine,
without the adapter). The adapter is a subpath export — it adds nothing
to the package's public surface parity matrix.

## Native core (napi addon, optionalDependencies)

The Rust core also reaches Node as a napi addon (`crates/napi`), shipped
as eight per-platform npm packages that are `optionalDependencies` of
`rhoella` (rhoella-ts#108). `npm install rhoella` installs exactly the
one platform package that matches the host (npm filters on
`os`/`cpu`/`libc`); the other seven are skipped. The `rhoella` package
itself ships no `.node` binary.

| Platform key | npm package | `os` / `cpu` / `libc` | Rust target | built on |
|---|---|---|---|---|
| `linux-x64-gnu` | `rhoella-linux-x64-gnu` | linux / x64 / glibc | `x86_64-unknown-linux-gnu` | `ubuntu-latest` |
| `linux-x64-musl` | `rhoella-linux-x64-musl` | linux / x64 / musl | `x86_64-unknown-linux-musl` | `ubuntu-latest` (zig) |
| `linux-arm64-gnu` | `rhoella-linux-arm64-gnu` | linux / arm64 / glibc | `aarch64-unknown-linux-gnu` | `ubuntu-latest` (zig) |
| `linux-arm64-musl` | `rhoella-linux-arm64-musl` | linux / arm64 / musl | `aarch64-unknown-linux-musl` | `ubuntu-latest` (zig) |
| `darwin-x64` | `rhoella-darwin-x64` | darwin / x64 | `x86_64-apple-darwin` | `macos-15-intel` |
| `darwin-arm64` | `rhoella-darwin-arm64` | darwin / arm64 | `aarch64-apple-darwin` | `macos-15` |
| `win32-x64-msvc` | `rhoella-win32-x64-msvc` | win32 / x64 | `x86_64-pc-windows-msvc` | `windows-latest` |
| `win32-arm64-msvc` | `rhoella-win32-arm64-msvc` | win32 / arm64 | `aarch64-pc-windows-msvc` | `windows-11-arm` |

### Status — publishing the platform packages (owner action pending)

The eight `rhoella-<platform>` package names are declared in
`optionalDependencies` (version 0.3.79) but **are not on npm yet**, so
`npm i rhoella` currently installs the pure TypeScript lane with the
loud fallback warning. `release-napi.yml` publishes them through npm
Trusted Publishing (OIDC, no token in the repository), and npm allows
a trusted publisher only on a package that already exists — so each of
the eight names needs one first publish with owner credentials plus the
trust registration (`npm trust github rhoella-<platform> --repo
rhoella/rhoella-ts --file release-napi.yml --allow-publish -y`). The
exact runbook, including building the tarballs with
`release-napi.yml -f dry_run=true` and the verification steps, is
[`docs/npm-platform-packages.md`](docs/npm-platform-packages.md). Every
release after that first publish is automated (see the releases
paragraph below).

**Enabling native today**, before the packages are on npm:

    npm run build:napi                                   # builds napi/index.<platform>.node (repo layout, found automatically)
    RHOELLA_NAPI_PATH=/path/to/rhoella.<platform>.node node yourapp.js   # or point at the built binary explicitly
    # or install a local platform package built with scripts/build-platform-package.mjs

`import { napiStatus } from "rhoella/node"` reports what the loader
resolved (`{ available, platform, package, path, error }`).

### Loader and fallback

`src/native.ts` (`loadNapiAddon()`) resolves the binding once, in order:

1. `RHOELLA_NAPI_PATH` — an explicit `.node` file, or a directory
   holding one (`napi/index.js`, a `package.json` main, or
   `rhoella.<platform>.node`). An explicit override that fails is an
   error — it never falls through.
2. the installed platform package `rhoella-<platform>` for the host
   (linux x64/arm64 × glibc/musl, darwin x64/arm64, win32 x64/arm64),
   resolved from the `rhoella` package's own location (nested
   `node_modules`) and then from the working directory (hoisted).
3. the workspace repo layout — `napi/index.js`, the output of
   `npm run build:napi` (plus `<cwd>/napi/index.js`).

`RHOELLA_NAPI_DISABLE=1` forces the pure TypeScript lane. `napiStatus()`
(exported from `rhoella/node`) reports the outcome:
`{ available, platform, package, path, error }`.

| | native addon present | addon absent |
|---|---|---|
| Fluent `Bundle`, parser, CST, MF2 | pure TS core (or the native fast path when the CLDR surface is attached) | pure TS core |
| CLDR locale surfaces (`pluralCategory`, `datePattern`, `unitName`, …) | routed through the Rust core after `useNodeCldrData()` (byte-identical to the pure readers) | pure TypeScript readers |
| UCA collation (`collationCompare`, `collationSortKey`, `collationSearch`, …) | native | raises the loud error naming the missing platform package |
| fallback behaviour | — | **loud**: `useNodeCldrData()` prints one warning on stderr (`rhoella: the native core is unavailable (…) — falling back to the pure TypeScript readers; install rhoella-<platform> …`) |

The browser bundle (`rhoella/browser`) never carries the loader (it is
stubbed at build time and stays pure).

    npm run build:napi                                   # the repo-layout addon (napi/index.<platform>.node + index.js)
    node scripts/build-platform-package.mjs --platform darwin-arm64 --pack   # stage + npm pack dist-napi/darwin-arm64/
    node scripts/smoke-napi-install.mjs --platform darwin-arm64             # pack the main tarball; smoke pure fallback + native lane
    node scripts/sync-napi-version.mjs [--check]         # sync npm/<platform>/package.json + optionalDependencies to the root version

CI builds and smokes the platform packages on their own runners
(`napi-prebuilds`) and cross-builds the three zig-linked Linux packages
(`napi-cross`). Releases: dispatch `release-napi.yml` first — it builds
and publishes the eight platform packages via npm Trusted Publishing
(each package must register `rhoella/rhoella-ts` + workflow
`release-napi.yml` as its trusted publisher on npmjs.com) — then
`release.yml`, which checks the platform packages are on the registry
(`scripts/check-platform-packages.mjs`) before publishing `rhoella`.
The one-time first publish of the eight new package names (npm allows
a trusted publisher only on an existing package) is an owner action:
see [`docs/npm-platform-packages.md`](docs/npm-platform-packages.md).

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

The test fixture under `fixtures/cldr/` is the sealed rhoella-cldr **0.2.57**
data tree (1,325 artifacts + 727 baked binaries; CLDR 49.1.0, Unicode
18.0.0 — including the Unicode 18 final GB9c and LB12a segmentation rule
overrides, the L2/26-135 break-DFA tables (`break-dfa.json`), the CLDR
49 `client-coverage.json` and the Unicode 18.0.0 normalization data
(`normalization.json`: compatibility decompositions and composition
exclusions) — none of which the wasm surface exposes, and the subset
builder leaves them out).

### WASI 0.3 component — `rhoella-wasi` (`wasm32-wasip3`)

Beside the browser wasm-bindgen build, the same Rust core builds for
**WASI 0.3** as a WebAssembly component for server and edge hosts
(`crates/wasi`, rhoella-ts#121): a line-delimited JSON request/response
server over stdin/stdout — one JSON request per line, one JSON response
per line (`{"ok":true,…}` / `{"ok":false,"error":"…"}`, the request's
`id` echoed back). The sealed CLDR package is read from a WASI-preopened
directory (`cldr_load`, every read checksum-verified against the
manifest seal; `cldr_verify` runs the full seal check), and the ops
cover `version`, `format` (Fluent, incl. CLDR plural selects),
`mf2_format` / `mf2_format_parts`, `segment`, `transliterate`,
`convert_unit`, `unit_quantity` and the `cldr_*` package ops.

    rustup target add wasm32-wasip3
    cargo build --release --manifest-path crates/wasi/Cargo.toml --target wasm32-wasip3
    wasmtime run --dir /path/to/rhoella-cldr/data::/data \
      crates/wasi/target/wasm32-wasip3/release/rhoella-wasi.wasm
    # then, per line:
    {"op":"cldr_load","dir":"/data"}
    {"op":"format","source":"hi = Hello, { $name }!","id":"hi","args":{"name":"World"}}
    {"op":"mf2_format","source":"hello {$place}","params":{"place":"world"},"bidiIsolation":"none"}

The `wasi` CI job builds the artifact (Rust stable, `wasm32-wasip3`),
installs wasmtime v52.0.1 (sha256-pinned), and runs
`node scripts/wasi-smoke.mjs` — a sealed subset built from
`fixtures/cldr`, preopened at `/data`, driving every op. Every published
release also carries the built component as `rhoella-wasi.wasm` (+
`.sha256`) — `.github/workflows/wasi-release.yml` rebuilds it on the
release event and uploads it to the GitHub Release. The protocol,
the op table and the limits are in [`docs/wasi.md`](docs/wasi.md).

## Security and supply chain

Report vulnerabilities privately through GitHub's private vulnerability
reporting — see [SECURITY.md](SECURITY.md).

Each release tarball is built in GitHub Actions and attested with SLSA
build provenance (`actions/attest-build-provenance` in
`.github/workflows/release.yml`); the attested tarball is the exact file
published to npm. Verify a downloaded release with:

    gh attestation verify rhoella-<version>.tgz --repo rhoella/rhoella-ts

npm releases use Trusted Publishing (OIDC — no long-lived publish
tokens). `.github/workflows/scorecard.yml` runs OpenSSF Scorecard weekly
and publishes the result to the Scorecard API (badge above). The
optional CLDR data package (`rhoella-cldr`) checksum-verifies every
artifact against its sealed manifest; the engine needs no ICU at runtime.
