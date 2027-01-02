# Changelog

Every notable change is documented here, newest first. The GitHub
Release objects are the canonical record — this file mirrors them
(rhoella/rhoella-ts).

## [v0.3.83](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.83) — 2027-01-02

Core lock 0.3.84 — the speed and benchmarking patch (rhoella/rhoella#504, rhoella/rhoella-rs#174–#177). The wasm and wasi exact pins and the napi lock move to rhoella **0.3.84**: primitive fast paths for case mapping (`case_map` ASCII byte paths, no `Vec<u32>` round trip), segmentation (two-level BMP symbol page table, borrowed locale key, pre-sized buffers), collation compare (uninitialized scratches, precomposed-Latin table) and list formatting (one scan per table, cached literal/placeholder step lists), beside the seven new ICU4X primitive rows and the benchmark harness expansion in the core's repository. `crates/wasi` reports the core version 0.3.84 — `CORE_VERSION`, the wasi smoke check and `docs/wasi.md` follow. No TypeScript source change; no public API change.

## [v0.3.82](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.82) — 2027-01-02

Core lock 0.3.83, the napi and wasm exports for the adjacent-use-case surfaces (rhoella/rhoella-ts#136, rhoella/rhoella#495) and the testsuite v0.1.33. The wasm and wasi exact pins and the napi lock move to rhoella **0.3.83** (case_map, qa_catalog, diff_catalog, pseudo_localize and the seven supplementary-register lookups in the core; `crates/wasi` reports the core version 0.3.83 — `CORE_VERSION`, the wasi smoke check and `docs/wasi.md` follow). **napi exports and native routing** for the eleven surfaces: `crates/napi` exports `caseMap`, `qaCatalog`, `diffCatalog`, `pseudoLocalize` and `cldrScriptMetadata` / `cldrTerritoryInfo` / `cldrPrimaryZone` / `cldrCalendarData` / `cldrCodeMappings` / `cldrLanguageGroup` / `cldrLanguageGroups`; the `NATIVE_CLDR_METHODS` routing table carries them so the host exports dispatch to the addon when it is active and fall back to the pure-TS implementations (the QA/diff wrappers unwrap the core's report object to the findings / changes arrays; an unknown `caseMap` kind delegates to the pure path so both lanes raise `RangeError`); `test_native_cldr.ts` replays the case (8,737), catalog-workflow (14 + 6 + 5) and supplementary-register (1,496) oracles through the binding against the pure lane. **WASM exports** for the same eleven surfaces in `crates/wasm` (wasm exports 139 → 150) with `case-map` and `supplementary-register` families in `CLDR_FAMILIES`; `crates/wasm/test.cjs` / `test-web.cjs` smoke them and `test_wasm_cldr.ts` replays the three oracles through the wasm build against the pure-TS reader — 79,844 checks over 141 artifacts and 45 families. The published wasm core grows 996,965 → 1,061,006 bytes (the case-mapping engine and the catalog/register surface; 1,093,439 bytes with the local wasm-pack 0.15.2 build). Fixture rhoella-cldr 0.2.58 and the vendored testsuite move to **v0.1.33** (surfaces.json all-column regeneration, 193 rows). Platform package manifests follow 0.3.82 (still owner-blocked on npm).

## [v0.3.81](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.81) — 2027-01-01

Core lock 0.3.82 — the primitive performance wave. The wasm and wasi exact pins and the napi lock move to rhoella **0.3.82** (primitive perf round 2, rhoella/rhoella-rs#167): the optionless `NUMBER($n)` plain-decimal fast path (177 → 35.7 ns locally; number format 0.54× ICU4X on the CI fourway run 53146359542 — faster than ICU4X on that row, gate bar 4× → 2×), the `list()` single-buffer composer and cached-pattern composition without the Arc clone (152.7 → 116 ns; 1.40×, bar 4× → 3×), collation scratch buffers with the ASCII direct weight table and bitmap (832 → 298 ns; 1.30×, bar 5× → 2.5×), the single-pass `plain_integer_magnitude` parse, and the `Formatter` borrowing the bundle transform instead of cloning the Arc (term references); plural category 6.05× (bar 13×; the floor is the override and Context locks plus the owned String). `crates/wasi` reports the core version 0.3.82 (`CORE_VERSION`, the wasi smoke check and `docs/wasi.md` follow); the wasm core rebuilds on the new core. Fixture rhoella-cldr 0.2.57 and the vendored testsuite v0.1.31 are unchanged. Platform package manifests follow 0.3.81 (still owner-blocked on npm).

## [v0.3.80](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.80) — 2027-01-01

Unicode 18.0.0 normalization on every path, the WASM parity exports and core 0.3.81. **Normalization pinned to UCD 18.0.0** (rhoella/rhoella#470, PR #132): `src/normalization.ts` ports the reference's worker algorithms — recursive canonical/compatibility decomposition (Hangul algorithmic), stable canonical ordering by combining class, canonical composition skipping `Full_Composition_Exclusion` — over the generated canonical tables (`src/normalization_data.ts`, 2,081 NFD decompositions and 1,002 combining classes, produced by `scripts/gen-normalization-data.mjs` from the reference's UCD 18.0.0 `collation_nfd.rb`) plus the sealed `normalization.json` compatibility decompositions (3,901) and exclusions (1,120) read through the new `Cldr.normalization()` accessor; the predefined ops NFC/NFD/NFKC/NFKD delegate to it (no `String.prototype.normalize` on the path) and the no-data law mirrors the reference (NFD works from the constants; NFC/NFKC/NFKD raise the loud `CldrError` without the package; a data-source change resets the Context memos). `test_normalization.ts` replays the shared 1,259-case oracle (`fixtures/normalization-oracle.json`, sha256 `28d98401…`) — 5,036 checks (four ops × two entry points) — with the curated UCD-18-new compatibility entries, exclusions, new combining classes and Hangul pins. **WASM parity for the 12 newer core surfaces** (PR #133): `crates/wasm` exports `grapheme_boundaries`, `word_boundaries`, `sentence_boundaries`, `line_break_opportunities`, `segment`, `transforms`, `transform_lookup`, `transliterate`, `convert_unit`, `convert_unit_to_parts`, `convert_unit_to_preferred` and `unit_quantity` (wasm exports 127 → 139); the wasm-CLDR loader's `CLDR_FAMILIES` gains segmentation (rules, unicode-properties, break-dfa), transforms (transforms, unicode-properties, normalization) and unit-conversion (unit-conversion, unit-preferences) and bounds in-flight fetches to 8; `test_wasm_cldr.ts` replays the segmentation (281), transforms (137 + 20 lookups + 285-id list + 4 errors) and unit-conversion (600 + 11) oracles through the wasm build against the pure-TS reader — 68,064 checks; the wasm core grows 646,493 → 1,035,213 bytes with the linked rule engines (browser budget follows on the site). Core pins: wasm and wasi exact pins and the napi lock move to rhoella **0.3.81** (`crates/wasi` reports core 0.3.81), the vendored testsuite moves to v0.1.31 (the Unicode normalization contract), fixture rhoella-cldr 0.2.57; platform package manifests follow 0.3.80 (still owner-blocked on npm).

## [v0.3.79](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.79) — 2027-01-01

Core lock 0.3.80, the Unicode 18.0.0 normalization fixture, and the `rhoella-wasi` release asset. The wasm and wasi exact pins and the napi lock move to rhoella **0.3.80** (the core's `migrate icu-mf1`, ClusterFuzzLite / cargo vet / reproducible-build gates and UCD 18.0.0 normalization tables) — `crates/wasi` reports the core version 0.3.80 (`CORE_VERSION`, the wasi smoke check and docs follow). The test fixture moves to rhoella-cldr **0.2.57**: `normalization.json` (UCD 18.0.0 — 3,901 compatibility decompositions and 1,120 Full_Composition_Exclusion code points), manifest/delta re-sealed (1,325 artifacts + 727 baked). New `.github/workflows/wasi-release.yml` (release event + dispatch) rebuilds the `rhoella-wasi` wasm32-wasip3 component and attaches `rhoella-wasi.wasm` with its `.sha256` to every GitHub Release — the first release asset besides the npm package. Platform package versions follow the main package (0.3.79; still owner-blocked on npm).

## [v0.3.78](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.78) — 2027-01-01

The 2027 wave: the remaining TR35 PluralRules laws, the `Intl.MessageFormat` adapter, the WASI 0.3 component, the 285-transform expansion, the cycle-guard and aether fixes, trust signals — on the core 0.3.79 pins and the rhoella-cldr 0.2.56 fixture.

- **PluralRules laws (rhoella/rhoella#462).** `src/plural-rules.ts`: operands discard the sign (`n = |x|` — en ordinal -1→one, -2→two, -3→few, -21→one; ar -3→few), `a..b` ranges match integer-valued operands only (be 3→few / 3.5→other, lt 3.5→many, ak/shi), and `category` resolves the full locale through the CLDR plural_rules subtag ladder (`pt-PT`'s own table beats `pt`; RULES under full locale then language). `fixtures/plural-ranges-oracle.json` matches the reference (2 of 4,932 rows changed: be/lt `1.5..2.5`); `test_plural_ranges.ts` now runs through the node loader (the native lane carries the laws since core 0.3.79).
- **`Intl.MessageFormat`-shaped adapter (rhoella/rhoella#463).** New subpath export `rhoella/intl-messageformat` (`src/intl-messageformat.ts`): `new MessageFormat(locales, source, options)` with `.format(values?, onError?)`, `.formatToParts(values?, onError?)`, `.resolvedOptions()`, `MessageFormatError` (type + message) — an eager `validateMf2` check at construction (Mf2SyntaxError / Mf2DataModelError), markup parts with the proposal's `source` key, `bidiIsolation` `"compatibility"` (default strategy) | `"none"`, `functions` in rhoella's host-handler contract, `dir`/`localeMatcher` in resolvedOptions. The official Unicode MF2 suite passes through the adapter **462/462** (259 string, 20 parts, 462 errors); the index surface is unchanged.
- **WASI 0.3 component — `rhoella-wasi` (rhoella-ts#121).** `crates/wasi` builds the rhoella core for `wasm32-wasip3` as a WebAssembly component (846,551 bytes, opt-level z + LTO + strip, pinned core `=0.3.78` at the time): line-delimited JSON over stdin/stdout with `version`, `cldr_load`/`cldr_verify`/`cldr_release`/`cldr_locales`/`cldr_reset` (sealed package from a WASI-preopened directory, SHA-256-checked), Fluent `format`, `mf2_format`, `mf2_format_parts`, `segment`, `transliterate`, `convert_unit`, `unit_quantity`. `scripts/wasi-smoke.mjs` runs it under wasmtime v52.0.1 (24 requests, 36 checks; wasmtime sha256-pinned in the new CI `wasi` job, artifact uploaded); `docs/wasi.md`. The browser wasm-bindgen build and the npm surface are unchanged.
- **Transforms 285 of 380 (rhoella/rhoella#470).** `src/transforms.ts` + `src/unicode_set.ts`: UnicodeSet string elements (`{abc}`, longest-first), `Any-Title`/`Title` (ICU TitlecaseTransliterator; 181-entry titlecase exception table differential-checked against Ruby), `\xHH` escapes, quoted backslashes, the `Fullwidth-Halfwidth` ↔ `Halfwidth-Fullwidth` inverse; oracle 137 cases / 20 lookups / 285-id supported list (sha256 `ae3d728e…`).
- **Cycle guard + aether (rhoella/rhoella-rs#145 fuzz find, rhoella/rhoella#479).** `renderArg`'s message-reference arm checks the stack before recursing (`n = {n -> *[key] Value}` → `Value`, indirect cycles → `Y`, call-argument cycle → `{k}`); the transform key forward match passes `ether: true` so keys match the end-of-text aether (`fa-fonipa-t-fa` `اً` → `æn`).
- **Trust signals (rhoella/rhoella#466).** `release.yml` packs (`npm pack --ignore-scripts`), attests the tarball with `actions/attest-build-provenance` (v4.2.2) and publishes the same attested bytes (Trusted Publishing unchanged); `scorecard.yml` (ossf/scorecard-action v2.6.0, SARIF + publish_results); `SECURITY.md`; README badges.
- **Native distribution docs (rhoella-ts#120).** `docs/npm-platform-packages.md` owner runbook; `release-napi.yml` publish loop idempotent with direct-registry verification (validated by a `dry_run=true` run building all 8 platforms); README honest status — the eight `rhoella-<platform>` names remain owner-gated on the first `npm trust github …` registration.
- **Unicode 18 / CLDR fixtures.** `fixtures/cldr` at rhoella-cldr **0.2.56** (1,324 artifacts + 727 baked: `break-dfa.json`, the GB9c and LB12a `segmentation-rules.json` overrides, the CLDR 49 date-formats/display-names/time-zones additions and `client-coverage.json`); `cldr-sweep.json` and `time-zones-oracle.json` refreshed for the alt-UTC formats; GB9c pins in `test_segmentation.ts`; `test_wasm_cldr.ts` server keep-alive fix on loaded hosts. Vendored testsuite **v0.1.30** (selector-cycle vectors in `core.json`, LB12a in the contract). The wasm and wasi exact pins and the napi lock move to rhoella **0.3.79**.

## [v0.3.77](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.77) — 2026-12-31

The wave-3 Fluent and CLDR surfaces, and the native-addon distribution. Fluent `DATETIME` + extended `NUMBER` (rhoella/rhoella#441): `src/number_format.ts` and `src/date_format.ts` extract the MF2 number/date engines (shared, the official suite stays 462/462) and extend them with the Fluent pipelines — `DATETIME` registered in `DEFAULT_FUNCTIONS` (ISO-8601 input, dateStyle/timeStyle, component skeletons, hour cycles, timeZoneName, fractional seconds, day periods, the `DATETIME()` fallback and the loud CldrError) and the full `NUMBER` options (signDisplay, significant digits, style percent/currency/unit with currencyDisplay/unitDisplay, notation scientific/engineering/compact with compactDisplay, numberingSystem, useGrouping), with a new `Cldr.unitIds`; the 299-case oracle replays byte-identically (`test_fluent_functions.ts`). Unicode text segmentation (rhoella/rhoella#442): `graphemeBoundaries`, `wordBoundaries`, `sentenceBoundaries`, `lineBreakOpportunities` (code point offsets) and `segment` over the sealed CLDR 49.1 rule chains and UCD 18.0.0 properties (`src/segmentation.ts`), the 281-case oracle green. CLDR transforms and unit conversion (rhoella/rhoella#445): `transforms`, `transformLookup`, `transliterate` (265 of 380 transforms) and `convertUnit`, `convertUnitToParts`, `convertUnitToPreferred`, `unitQuantity` (`src/transforms.ts`, `src/unit_conversion.ts`, the UnicodeSet/property resolver shared in `src/unicode_set.ts`), both oracles green (119 + 19 + 265 + 4 and 600 + 11 cases). Native addon distribution (rhoella/rhoella-ts#108): the eight platform packages `rhoella-<platform>` (os/cpu/libc manifests, `scripts/napi-platforms.mjs` + `scripts/build-platform-package.mjs`), declared in `optionalDependencies`; `loadNapiAddon()` resolves `RHOELLA_NAPI_PATH` → the installed platform package → the repo layout with a loud fallback to the pure-TS reader (`RHOELLA_NAPI_DISABLE=1`, `napiStatus()`); `napi-prebuilds` / `napi-cross` CI jobs, `release-napi.yml` and the `release.yml` platform gate (publishing the new package names awaits the npm trusted-publisher registration for them). The wasm exact pin and the napi lock move to rhoella 0.3.78 (the wasm and native lanes gain the new Fluent and CLDR surfaces from the core), the fixture is rhoella-cldr 0.2.52, and the vendored testsuite moves to v0.1.24 (surfaces.json regenerated — 144 TypeScript exports).

## [v0.3.76](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.76) — 2026-12-31

The wasm CLDR surface, the verified browser loader and the subset builder (rhoella/rhoella-ts#109). `crates/wasm` exports the CLDR locale functions over the text seam (`set_cldr_manifest` + `add_cldr_artifact`) — 116 wasm-bindgen exports calling the same `rhoella::cldr_data` functions the native and pure-TS lanes carry: `plural_category` / `plural_rules` / `plural_range`, `list` / `list_patterns`, `display_name` / `code_pattern` / `locale_display_pattern` / `subdivision_names` / `subdivision_name`, `number_symbols` / `number_format` / `number_patterns` / `number_symbols_for` / `compact_decimal_formats` / `compact_decimal_pattern` / `currency_spacing` / `numbering_system` / `numbering_systems` / `default_numbering_system` / `other_numbering_systems`, `date_pattern` / `date_skeleton` / `date_interval_patterns` / `date_interval_pattern` / `interval_format_fallback` / `date_field_name` / `relative_date` / `relative_time_pattern` / `day_period_rules` / `day_period` / `calendar_symbols` / `calendar_symbols_in` / `calendar_preference` / `time_data` / `week_data` / `delimiters`, `time_zone_name` / `time_zone_exemplar_city` / `metazone_name` / `time_zone_formats` / `time_zone_metazone`, `unit_name` / `unit_pattern` / `unit_compound_pattern` / `unit_sequence` / `duration_pattern` / `coordinate_unit_name` / `coordinate_unit_pattern` / `unit_preferences` / `unit_preference` / `unit_gender` / `unit_grammatical_pattern`, `currency_name` / `currency_symbol` / `currency_pattern` / `currency_fraction`, `collation_compare` / `collation_sort_key` / `collation_search` / `collation_parent` (the runtime collation options in the TypeScript shape or the core's JSON text), `canonical_locale` / `parent_locale` / `maximize_locale` / `minimize_locale` / `language_matching` / `language_match_distance` / `locale_layout` / `measurement_data` / `locale_keywords`, `rbnf` / `rbnf_rulesets` / `spellout` / `ordinal` / `spellout_decimal` / `ordinal_decimal`, the supplemental families (`territory_*`, `windows_zone*`, `subdivision_contains` / `subdivision_container` / `subdivision_containment`, `character_fallback(s)`, `grammatical_*`, `emoji_annotation(s)` / `emoji_derived_*`, `bcp47_*`, `subdivision_alias` / `zone_alias`, `person_name*`, `segmentations` / `sentence_suppressions`, `context_transform(s)` / `character_label*` / `typographic_name(s)` / `exemplar_characters`, `rg_scope`) and `release` / `locales` / `verify`. Object results are plain JS objects with JSON `null` as JS `null` (`serialize_maps_as_objects` + `serialize_missing_as_null`), errors are thrown strings in the core's Display form (`"CldrError: …"`), optional arguments default to the TypeScript lane's defaults; the punctuation profiles are not exported (their 124 KB of embedded profile data is not worth the binary size). The wasm leg reads the JSON artifacts (the full package's baked binaries are not consumed).

`rhoella/wasm-cldr` is the verified browser loader beside `rhoella/wasm` (subpath export, browser-compatible TS with a CJS twin): `WasmCldrLoader.create({ wasm, baseUrl, manifest?, fetch?, subtle?, verify? })` attaches the manifest (`set_cldr_manifest`), and `load(locales, families)` / `loadLocale(locale, families)` / `addArtifact(path)` fetch ONLY the artifacts those locales and families read — the root singletons a family names and each locale's artifact per directory family, resolved through the same subtag ladder the core uses — verify every artifact's SHA-256 and byte length against the manifest seal with WebCrypto BEFORE `add_cldr_artifact`, and throw `CldrSealError` on a mismatch (a missing artifact is an HTTP failure the same way); the `CLDR_FAMILIES` / `DEFAULT_FAMILIES` table names the roots and directories (plural, plural-range, list, number, number-patterns, numbering-systems, compact-decimals, currency-supplemental, week, locale, language-matching, layout, measurement, day-period, unit-preferences, calendar-preferences, time-data, time-zone-metazones, subdivision-names, subdivision-containment, territory-containment, windows-zones, character-fallbacks, grammatical, bcp47, extensions, and the per-locale directories display-names, units, currencies, date-formats, date-fields, date-intervals, calendars, delimiters, rbnf, time-zones, person-names, annotations, annotations-derived, collation). `scripts/build-cldr-subset.mjs` builds a small sealed locale subset (the selected root artifacts and per-locale family artifacts byte for byte, a manifest listing only the included artifacts with their seals, no baked binaries; `--check` compares a committed subset against what would be built). Tests: `test_wasm_cldr.ts` (in `npm test`, skipping without a wasm build; the CI wasm job builds the node target and runs it) loads a subset built from the fixture package through the loader and replays the oracle corpora through the wasm exports and the pure-TS reader on the same subset — plural categories and ranges, lists, display names, subdivisions, number configs, date intervals, day periods, calendars, time zones, units, currencies, collation goldens and runtime options, locale aliases, likely subtags, parent locales, language matching, measurement, week data, territory / subdivision containment, character fallbacks, grammatical features, emoji annotations, BCP 47, person names, cldr-misc, extensions and RBNF — 65,954 checks, plus the loader's tamper / truncation / missing-artifact `CldrSealError`s and per-locale laziness; `test.cjs` / `test-web.cjs` / `smoke-wasm.mjs` exercise the CLDR exports and the loader (also over the packed tarball). `test_surface_parity.ts` now lets the wasm column add exports the testsuite v0.1.20 matrix predates — each must name a surface id the matrix carries — while still failing on a removed export. Size (local web-target release build, `wasm-pack build crates/wasm` + wasm-opt -Oz): `rhoella_wasm_bg.wasm` 438,902 → 646,493 bytes (+47%), the JS glue 30.6 KB → 172.5 KB (62.2 KB minified).

## [v0.3.75](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.75) — 2026-12-31

Core lock 0.3.76 and the cross-leg surface parity matrix (rhoella/rhoella-rs#125, #127). The napi workspace lock and the wasm exact pin move from rhoella 0.3.75 to 0.3.76 (the crate that ships the standalone `rhoella` CLI and `rhoella fmt`). The vendored testsuite moves to rhoella-testsuite v0.1.20 (`surfaces.json` — the cross-leg public surface parity matrix); `test_surface_parity.ts` (in `npm test`) diffs the TypeScript package's exported functions against the matrix's `ts` column (132 exports) and the wasm-bindgen exports of `crates/wasm/src/lib.rs` against the `wasm` column (5 free functions + 6 `WasmBundle` methods), failing loudly on any surface added to or removed from a leg without the matrix. No TypeScript engine source change.

## [v0.3.74](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.74) — 2026-12-30

The sealed fixture moves to rhoella-cldr 0.2.49 — baked JSON trees (rhoella/rhoella#440, the second slice of the zero-copy binary artifacts wave): `units/<locale>.bin`, `display-names/<locale>.bin`, `currencies/<locale>.bin`, `time-zones/<locale>.bin`, `calendars/<locale>.bin`, `rbnf/<locale>.bin` (96, 96, 96, 96, 96, 90) and `subdivision-names.bin` — 571 `json-tree-v1` binaries sealed beside the JSON sources in the family manifests' and the package manifest's `baked` map; the JSON artifacts stay the source and the fallback. The napi lock and the wasm exact pin move to rhoella 0.3.75 (rhoella/rhoella-rs#130): the native engine maps the tree binaries by reference through an mmap and reads each accessor's subtree by key path, materializing only the requested record; the wasm build and big-endian hosts serve the sealed JSON. package 0.3.74. No TypeScript source change.

## [v0.3.73](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.73) — 2026-12-30

Behavior-suite skips closed (rhoella/rhoella#444, rhoella-testsuite v0.1.19). Message references isolate per the canonical upstream expectation: `bar = { foo } Bar` with `useIsolating` renders `\u2068Foo\u2069 Bar` (nested references compose), matching fluent.js; bare term references and string literals stay unisolated (the upstream Rust suites). `test_behavior.ts` overrides the three upstream `skip: true` flags the engine now meets (`isolating.yaml`'s message-reference, date-typed variable and complex interpolation cases) and the two suite-level cyclic-selector flags, and gates the counts against the pin (175 pass, 4 skipped — a new skip fails the run). The vendored testsuite moves to v0.1.19 (`upstream/behavior/manifest.json`, rewritten `RUNTIME-CONTRACT.md`). The napi lock and the wasm exact pin move to rhoella 0.3.74 (the same isolation change in the core, and the MF2 number range bound fixing a fuzz-found formatter hang on huge exponents). Found by the `mf2` fuzz target in the same CI run: a number literal with a huge exponent (`22200846463E11031248`) expanded into an 11-million-digit plain decimal and hung the formatter (libFuzzer timeout). The number functions now bound the plain expansion — at most 1,000 integer digits and a scale of 1,000 — and report out-of-range operands as a bad operand (the literal-source fallback), in the reference and every port; three oracle cases and `tests/mf2.rs::huge_number_literals_are_bad_operands_not_hangs` pin it.

## [v0.3.72](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.72) — 2026-12-30

The sealed fixture moves to rhoella-cldr 0.2.48 — baked annotation maps (rhoella/rhoella#440, the first slice of the zero-copy binary artifacts wave): `annotations/<locale>.bin` and `annotations-derived/<locale>.bin` (155 binaries: 78 + 77 locales) are sealed in the manifests' `baked` map beside the JSON sources, which stay the source of truth and the fallback. The napi binding's lock and the wasm exact pin move to rhoella 0.3.73 (rhoella/rhoella-rs#128): the native engine reads the annotation maps by reference through an mmap on little-endian hosts (binary-search lookup, no JSON parse); big-endian hosts, WebAssembly and a package without the binaries serve the sealed JSON. No TypeScript source change.

## [v0.3.71](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.71) — 2026-12-30

The napi lock and the wasm exact pin move to rhoella 0.3.72: the baked UCA root falls back to the sealed JSON source on big-endian hosts (`verify()` seal-checks the raw baked bytes and the first collation call serves `collation/root.json`; little-endian hosts unchanged). No TypeScript source change.

## [v0.3.70](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.70) — 2026-12-30

CLDR 49.1.0 and three new CLDR surfaces (rhoella/rhoella-cldr#167, rhoella/rhoella#435, #436, #437). The sealed fixture moves to rhoella-cldr 0.2.47 (CLDR 49.1.0; four `date-formats` skeleton weekday patterns fixed in de, de-AT, de-CH, pt). `subdivisionNames(locale)` / `subdivisionName(code, locale)` (rhoella#435): the CLDR cldr-subdivisions-full display names through the subtag ladder — the record carries `names` (code → display name: `ad02` → "Canillo", `gbeng` → "England"; the full 5,425-name table on `en`, the localized entries the other locales define, 3 in most), `locale` and `inherited_from`; null for a locale the package carries no names for (bo, eo, nb, xh) or an unknown code. `numberPatterns(locale)` (rhoella#436): the remaining number config beside `numberSymbols` — `scientific_pattern` (`#E0`, `[#E0]`, `#`), the rational patterns (`rational_pattern` `{0}⁄{1}`, `rational_integer_pattern`, `rational_integer_pattern_alt`, `rational_usage`) and `misc_patterns` (`approximately`, `atLeast`, `atMost`, `range`). `localeDisplayPattern(locale)` (rhoella#437): `locale_pattern` ("{0} ({1})"), `locale_separator` ("{0}, {1}") and `locale_key_type_pattern` ("{0}: {1}") from the display-names artifact. The napi binding exports the four functions (`cldrSubdivisionNames`, `cldrSubdivisionName`, `cldrNumberPatterns`, `cldrLocaleDisplayPattern`), all in the native routing table; the napi lock and the wasm exact pin move to rhoella 0.3.71. Tests: `test_subdivision_names.ts`, `test_number_patterns.ts`, `test_locale_display_pattern.ts` replay the reference oracles; `test_cldr_sweep.ts` sweeps 34 surfaces × 96 locales.

## [v0.3.69](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.69) — 2026-12-29

WebAssembly round 4 (rhoella/rhoella-ts#104): `WasmBundle` drops its private catalog inventory and the second `rhoella::parse(source)` call in `add_resource` — `message_ids()` and `message_attributes(id)` now delegate to the core's new `Bundle::message_ids` / `Bundle::message_attributes` listing API (rhoella/rhoella-rs#117, core 0.3.70). `rhoella_wasm_bg.wasm` shrinks 1,548 bytes: 440,862 → 439,314 bytes (both measured with `wasm-pack build crates/wasm` against the published core 0.3.70), and the wasm node smoke (`node crates/wasm/test.cjs`) passes. The napi workspace lock and the wasm exact pin move to rhoella 0.3.70. No TypeScript source change.

## [v0.3.68](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.68) — 2026-12-29

The napi lock and the wasm exact pin move to rhoella 0.3.69 (rhoella/rhoella-rs#111, #112, #113, #114): tailored collation comparators keep only their deltas and share the root comparator's mmap, `verify()` parses-and-drops (no parsed cache), the parser allocation diet, and `tools/bench_refresh.rb`. WebAssembly round 3 measured and closed (rhoella/rhoella-ts#102): the ≤ ~400 KB target is not reachable with low-risk changes — `core::fmt::float` (14,286 B after `wasm-opt -Oz`) stays linked through serde's `Unexpected::Float` error formatting (serde_json's deserializer and serde-wasm-bindgen both reach serde's default `Error::invalid_type` → `Display for Unexpected` → `Display for f64`; an flt2dec-free `Dec::from_f64` left the flt2dec symbol set identical and added 2,133 B — reverted), the extra wasm-opt passes (`--converge`, `--merge-similar-functions`) gain 4 bytes, and the new core is size-neutral (local 439,624 → 440,476 B); the top-function table is recorded on the issue. No TypeScript source change.

## [v0.3.67](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.67) — 2026-12-28

The napi lock and the wasm exact pin move to rhoella 0.3.68 (rhoella/rhoella#398): the core gains the baked UCA root reader (`collation/root.bin` read by reference through an mmap, JSON fallback). `memmap2` is target-gated to non-wasm32 targets — the wasm build carries none and keeps the JSON path. No TypeScript source change.

## [v0.3.66](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.66) — 2026-12-28

The WebAssembly core moves to rhoella 0.3.67 and shrinks 19.5% (rhoella-rs#103, rhoella-ts#97): the core replaces the `unicode-normalization` dependency with its own canonical-decomposition tables (the Ruby reference's baked `Collation::NFD_DECOMPOSITIONS` / `CANONICAL_COMBINING_CLASSES`) and its two Unicode case-mapping sites became ASCII — `rhoella_wasm_bg.wasm` is 421,584 bytes (was 523,884; the data segment 174,855 → 80,879), measured with `wasm-pack build crates/wasm`. The cold path in the same core: `Bundle::format_with_args` (a borrowed `(name, value)` slice) and the first format on an unindexed bundle scanning the spans without building the index. `crates/wasm` exact pin and the napi lock move to 0.3.67 (the lock drops `unicode-normalization` and `tinyvec`). No TypeScript source change.

## [v0.3.65](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.65) — 2026-12-27

The official Unicode MessageFormat 2 conformance suite runs in the TypeScript leg (rhoella/rhoella#411): `test_mf2_suite.ts` replays `testsuite/mf2/*.json` — the vendored rhoella-testsuite v0.1.18 copy of `unicode-org/message-format-wg` `test/tests` at `f7de92a0593b`, 462 cases — with the suite's own assertions (`exp`, `expParts`, `expErrors` in order) and **462/462 pass** (259 string, 20 parts, 462 error assertions). New value-returning host-handler contract in `Mf2Options.functions` (rhoella/rhoella#411): an entry may be a `Mf2HostHandler` (`resolve(operand, options, ctx)` returning an `Mf2HostValue` with `format`/`unwrap`/`parts`/`selectable`/`matches`/`betterThan`/`direction`, throwing `Mf2FormatError` for a format error) beside the legacy `RhoellaFunction` — the Ruby/Python handler contract; the suite's test-only functions (`:test:function`, `:test:select`, `:test:format`) are host handlers, never in the library. The vendored testsuite moves to v0.1.18. No breaking change.

## [v0.3.64](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.64) — 2026-12-27

The WebAssembly core shrinks by 21.5% (rhoella/rhoella-ts#95): `crates/wasm` gets a size-first release profile (`opt-level = "z"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`) and `wasm-opt -Oz` with the bulk-memory feature flags the size profile needs — `dist/wasm/rhoella_wasm_bg.wasm` goes from 667,789 to 523,884 bytes (the full MessageFormat 2 had grown it 81% over 0.3.62). The napi workspace lock and the wasm crate's exact pin move to core 0.3.65 (compiled CLDR plural rules in the Context layer — plural select is no longer the 20x outlier of the head-to-head bench), and the wasm wasm-bindgen/node smokes pass unchanged.

## [v0.3.63](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.63) — 2026-12-27

MessageFormat 2 is now the full Unicode specification (rhoella/rhoella#405; the Ruby reference's `docs/messageformat2.md` is the contract). `mf2Format(source, params, locale, options)` implements the specification's ABNF grammar (unquoted literals and the full Unicode name classes, markup, attributes, the `s`/`o` whitespace rules with bidi marks, NFC name/key comparison), the data-model validation (`Mf2DataModelError` with the specification's `type`; syntax errors stay `Mf2SyntaxError`), `.match` pattern selection (exact numeric keys, CLDR plural/ordinal keywords, `select=plural|ordinal|exact`, catch-all precedence), the default function registry — `:string`, `:number` (intl-NumberFormat options and rounding over the sealed CLDR number symbols/patterns), `:integer`, `:percent`, `:offset`, `:currency` (locale currency pattern, display forms, currency fraction digits), `:date`/`:time`/`:datetime` (ISO literals, CLDR date skeletons and calendar symbols), plus `:spellout`/`:ordinal` — `u:dir`/`u:id`, the Default Bidi Strategy (now the default), the specification's fallback shapes and the recoverable error list (`options.errors`). New: `mf2FormatParts(source, params, locale, options)` (the structured parts) and the `Mf2Options` object (`bidiIsolation`, `errors`, `functions` — a host registry extending the defaults; the old fourth positional `registry` argument is replaced by `options.functions`). `test_mf2.ts` replays the version-2 oracle (`fixtures/mf2-oracle.json`, 182 cases: `want`, `errors` in order, `parts`, data-model and syntax errors, `bidi_isolation`) — the Ruby reference passes 462/462 of the official unicode-org conformance suite on the same semantics. The `rhoella/wasm` export follows the core: `mf2_format` takes string/number/boolean params under the Default Bidi Strategy, and the module gains `mf2_format_with` (`{ text, errors }`) and `mf2_format_parts` (`{ parts, errors }`); `crates/wasm` pins the core `=0.3.64` exactly — its lock is gitignored, and a caret resolved the just-published 0.3.64 API under the 0.3.63 wasm source. The napi workspace lock moves to core 0.3.64.

## [v0.3.62](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.62) — 2026-12-25

The napi core moves from rhoella 0.3.59 to **0.3.63** (the workspace `Cargo.lock`): 0.3.60 adds the in-memory CLDR data source, 0.3.61–0.3.62 move the wasm crate to this repository and carry the crates.io metadata, and 0.3.63 is the Context architecture — Data and Context as explicit layers behind the one lock, cleared together on a source change. The fleet release audit (rhoella-testsuite `tools/release_audit.rb`) tolerates at most two patch releases of core-lock lag; the lock had been four behind. The full suite passes unchanged on the rebuilt addon — native CLDR and Bundle parity, the behavior suite, the oracle replays, the fuzz corpus and the CLDR sweep; no TypeScript API changes.

## [v0.3.61](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.61) — 2026-12-23

The Context architecture (owner ruling 2026-12-23): the module state splits into two explicit layers — `Data` (`src/data.ts`: the attached reader, the manifest, the parsed artifacts, the verified punctuation profiles and the derived locale indexes, frozen and shared by identity across calls) and `Context` (`src/context.ts`: the RBNF rule groups compiled FROM the data). A source change (`useCldrData` / `useNodeCldrData` / `clearCldrData`) resets both layers together. The engine flags (the native-surface handle and the parser re-entrancy flag) are the only other module state. `test_context_architecture.ts` pins the contract; public API unchanged.

## [v0.3.60](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.60) — 2026-12-22

The WebAssembly catalog inventory (rhoella/rhoella#296 #32): `WasmBundle` gains `message_ids()` — every accepted entry's id in first-seen order, terms keeping their leading `-` — and `message_attributes(id)` — the message's sorted attribute names, an empty array for an unknown id. The wasm bench on www.rhoella.org now takes its message and attribute pickers and its highlight catalog from the wasm engine itself instead of the pure `Bundle`. `crates/wasm/test.cjs`, `test-web.cjs` and the package smoke pin the listing.

## [v0.3.59](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.59) — 2026-12-20

The WebAssembly core ships inside the `rhoella` package as the `rhoella/wasm` export (rhoella/rhoella#266) — one package, one install: `crates/wasm` (wasm-bindgen, web target) is built during `prepack` into `dist/wasm`, carrying `WasmBundle` (Fluent bundles), `mf2_format` (MessageFormat 2 v1 core subset) and the CLDR data seam (`set_cldr_manifest` / `add_cldr_artifact` — the sealed package from host strings, checksum-verified); the separate `rhoella-wasm` npm package and its `wasm-release.yml` workflow are gone; the release workflow and the pack-smoke gate build and smoke the export (`scripts/smoke-wasm.mjs`).

## [v0.3.58](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.58) — 2026-12-20

The concrete syntax tree and the incremental parser (rhoella/rhoella#271): `cstParse(source)` is a lossless, span-carrying CST (contiguous entries: comment/blank trivia, message nodes with id/id_span/attributes, junk; code-point spans, 1-based line/column), `cstPrint` round-trips, `CstStream` (feed/finish) is the incremental parser (chunk boundaries never split a node; the emitted entries equal `cstParse` of the whole input), and `cstDiagnostics(source)` gives the parser's error records with line/column/span. `test_cst.ts` replays the oracle (fixtures/cst-oracle.json: 39 fixtures + 11 chunked stream runs + 4 diagnostics).

## [v0.3.57](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.57) — 2026-12-20

Runtime collation options and collation search (rhoella/rhoella#270): `collationSortKey(input, locale?, options?)` / `collationCompare(a, b, locale?, options?)` accept the runtime options — `strength`, `caseFirst`, `caseLevel`, `numeric`, `ignorePunctuation` (the JSON options object goes to the rhoella 0.3.59 core) — and `collationSearch(haystack, needle, locale?, options?)` returns the first match as `[start, end]` code-point offsets (or null). `test_collation_options.ts` replays the ICU-gated oracle (fixtures/collation-options-oracle.json: 12 option sets x 1,540 pairs + 16 search vectors); the napi crate pins rhoella 0.3.59.

## [v0.3.56](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.56) — 2026-12-19

MessageFormat 2 — the v1 core subset (rhoella/rhoella#269): `mf2Format(source, params, locale)` and `Mf2SyntaxError` (`src/mf2.ts`, exported from the index) — patterns, escapes, placeholders, `.input`/`.local` declarations, the mapped `:number`/`:string`/`:spellout`/`:ordinal` registry and the fallbacks. `test_mf2.ts` replays the 67-case oracle (`fixtures/mf2-oracle.json`).

## [v0.3.55](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.55) — 2026-12-19

Differential fuzzing (rhoella/rhoella#264): `test_fuzz_corpus.ts` (the reference-generated corpus: construction errors, hasMessage answers, format results) and `test_cldr_sweep.ts` (31 locale surfaces × 96 baked locales). Fix found by the fuzzer: the construction-error list now records every junk line separately (the reference's shape) rather than coalescing a consecutive junk run into one record.

## [v0.3.54](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.54) — 2026-12-19

The rgScope supplemental (rhoella/rhoella#261): `rgScope()` returns the 16 ordered rgPath XPath declarations from the CLDR repository's supplemental rgScope.xml (an XML-only supplemental, not projected into cldr-json). Fixture to rhoella-cldr v0.2.41; napi to rhoella 0.3.54; the rg-scope oracle pins the surface.

## [v0.3.53](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.53) — 2026-12-19

The numbers.json families (rhoella/rhoella#254, #260, #262): `compactDecimalFormats(locale)` returns the short/long compact decimal magnitude maps; `compactDecimalPattern(locale, magnitude, count, style)` one pattern (the count falls back to other; `en` 1000 short -> "0K", `fr` 1000 long count "1" -> "mille"; null for an unknown style, magnitude or locale); `currencySpacing(locale)` the before_currency / after_currency rules; `numberSymbolsFor(locale, numberingSystem)` the per-numbering-system symbol record (`ar`/`arab`, `hi`/`deva`, `zh`/`hanidec`, ...). Fixture to rhoella-cldr v0.2.40; napi to rhoella 0.3.53; the 738-case numbers-families oracle pins the surface.

## [v0.3.52](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.52) — 2026-12-19

The cldr-misc families (rhoella/rhoella#255-#259): `localeLayout(locale)` returns the locale's text-direction facts (`character_order` left-to-right / right-to-left, `line_order` top-to-bottom) through the subtag ladder; `contextTransforms(locale)` / `contextTransform(locale, usage, context)` the usage -> context -> transform maps (`fr` languages/ui_list_or_menu -> "titlecase-firstword"; the data-less locales take `{}`); `characterLabels(locale)` / `characterLabel(locale, key)` / `characterLabelPattern(locale, key)` the character-label maps (`digits` -> "digit", `strokes_count_one` -> "{0} stroke"); `typographicNames(locale)` / `typographicName(locale, code)` the axis/style/feature names (`ital` -> italic, `ital-subtype-1` -> cursive, `de` -> "Kursivstellung"); `exemplarCharacters(locale)` the characters record. Fixture to rhoella-cldr v0.2.39; napi to rhoella 0.3.52; the 3,681-case cldr-misc oracle pins the surface.

## [v0.3.51](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.51) — 2026-12-18

The last extension surfaces (rhoella/rhoella#248-#251): `localeKeywords(locale)` parses the BCP 47 `-u-` extension (`de-u-co-phonebk` → `{co: "phonebk"}`, valueless keys → `true`, multi-subtag values joined with `-`, `null` without a `-u-` extension); `segmentations(locale)` / `sentenceSuppressions(locale)` read the segmentation metadata (SentenceBreak suppressions; variables; segment_rules); `unitGender(unit, locale, form)` and `unitGrammaticalPattern(unit, count, grammaticalCase, locale, form)` expose the units grammatical variants (`length-kilometer`/`de` → `"masculine"`; dative/other → `"{0} Kilometern"`); `emojiDerivedAnnotation(emoji, locale)` / `emojiDerivedAnnotations(locale)` the derived emoji annotation maps (77 locales, per-key ladder fallback). Fixture to rhoella-cldr v0.2.38; the napi addon through the Rust core 0.3.51; the 123-case extensions oracle (`test_extensions.ts`) pins the surface.

## [v0.3.50](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.50) — 2026-12-18

The person names (rhoella/rhoella#245): `personNames(locale)` returns the locale's personNames record through the subtag ladder — the `givenFirst` / `surnameFirst` lists, the default `formality` and `length`, the space replacements, the `initial` / `initialSequence` patterns, the `personName` pattern graph and `sampleName`; `personNameOrder(locale)` the locale's default name order (`givenFirst` or `surnameFirst`); `personNamePattern(locale, options)` one pattern from the graph (defaults: the locale's order / length / formality, the `referring` usage). Fixture to rhoella-cldr v0.2.37; the napi addon through the Rust core 0.3.50; the 287-case oracle (`test_person_names.ts`) pins the surface.

## [v0.3.49](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.49) — 2026-12-18

The BCP 47 keyword registry and the subdivision/zone aliases (rhoella/rhoella#242): `bcp47Keyword(key)` returns one extension keyword record (description, optional alias/value_type, the value table — `ca` → calendar: `buddhist` "Thai Buddhist calendar", `gregory` alias `gregorian`; `m0` the transform mechanism) across the `u` and `t` tables, `bcp47Keywords()` the whole baked registry (29 `u` keys, 8 `t` keys, 1,080 values). `subdivisionAlias(code)` returns the subdivision alias record (`cn11` → `cnbj`, `lud` → `lucl ludi lurd luvd luwi`) and `zoneAlias(zoneId)` the time zone alias record (`Africa/Timbuktu` → `Africa/Bamako`, `CST6CDT` → `America/Chicago`); `null` for unknown codes. Fixture to rhoella-cldr v0.2.36; the napi addon through the Rust core 0.3.49; the 232-case oracle (`test_bcp47.ts`) pins the surface.

## [v0.3.48](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.48) — 2026-12-18

The emoji annotations (rhoella/rhoella#239): `emojiAnnotations(locale)` returns the locale's annotation map through the subtag ladder (the 78 baked CLDR annotation locales; 65 complete 1,975-entry maps and 13 partial override maps — `en-AU` 310, `en-001` 492, `de-CH` 188, `es-419` 1,405; `en-US` → `en`, `de-AT` → `de`; `null` for `bo`, `eo`, `nb-NO`, `xx`). `emojiAnnotation(emoji, locale)` returns one emoji's `{default: [keywords…], tts: [name]}` record with per-key ladder fallback (the locale's own map first, then its parent subtag maps: `😀` in `en-AU` → `en`; `😃` → the `en-AU` override) and `null` for an unknown emoji. Fixture to rhoella-cldr v0.2.35; the napi addon through the Rust core 0.3.48; the 385-case oracle (`test_annotations.ts`) pins the surface.

## [v0.3.47](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.47) — 2026-12-18

The grammatical features (rhoella/rhoella#236): `grammaticalFeatures(locale)` returns the locale's nominal grammatical-feature record — `grammatical_case` (`de` → nominative genitive dative accusative; `ru` → 8 cases), `grammatical_gender` (`de` → masculine feminine neuter), `grammatical_definiteness` (`he` → definite indefinite construct), and the `units` scope restricted lists (`ru` units → nominative accusative dative genitive prepositional instrumental) — through the locale ladder; `null` for an unknown locale, `{}` for the twelve featureless locales (`en`, `ja`, `zh`, …). `grammaticalDerivations(locale)` returns the `derive_compound`/`derive_component` rules (the `de`/`fr` own records, else the root `und` record), `personListGender(locale)` the gender-list policy (`neutral`/`mixedNeutral`/`maleTaints`), and `grammaticalData()` the whole baked record (61 locales, 3 derivations, 55 person-list entries). Fixture to rhoella-cldr v0.2.34; the napi addon through the Rust core 0.3.47; the 154-case oracle (`test_grammatical_features.ts`) pins the surface.

## [v0.3.46](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.46) — 2026-12-18

The language matching (rhoella/rhoella#233): `languageMatchDistance(desired, supported)` returns the TR35 §4.4 matching distance between two locale ids — `en-AU` → `en-GB` 3, `en-US` → `en-GB` 5, `es-419` → `es-419` 0, `zh-Hant` → `zh-Hans` 54, `nb` → `no` 1, `ja-Hrkt` → `ja-Jpan` 5, `und` → `en` 134 — over the whole 381-rule `languageMatch` table (paradigm locales, match variables with `+`/`-` membership and `$!` negation, wildcard patterns, oneway rules, level by dash count). `languageMatching()` returns the sealed artifact (381 rules, 6 paradigm locales, 4 match variables with expanded regions). Fixture to rhoella-cldr v0.2.33; the napi addon through the Rust core 0.3.46; the 2,601-case oracle (`test_language_matching.ts`) pins the surface.

## [v0.3.45](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.45) — 2026-12-18

The character fallbacks (rhoella/rhoella#230): `characterFallback(code)` returns the ordered substitute strings for a `U+XXXX` code point — `U+00AD` → `-`, `U+2015` → `—` then `-`, `U+00A9` → `(C)`, `U+058F` → `AMD`, `U+FF9E` → `゛`, `U+3000` → two spaces, `U+20B5` → `¢`, `Ȼ`, `GHS`; `null` for an unknown code point. `characterFallbacks()` returns the whole 169-entry map (179 substitute strings). Fixture to rhoella-cldr v0.2.32; the napi addon through the Rust core 0.3.45; the 173-case oracle (`test_character_fallbacks.ts`) pins the surface.

## [v0.3.44](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.44) — 2026-12-18

The subdivision containment (rhoella/rhoella#227): `subdivisionContains(code)` returns a container's contained subdivision codes — `GB` → `gbeng gbnir gbsct gbwls`; `US` → 57 subdivisions; the nested `aznx` → `azbab azcul azkan aznv azord azsad azsah azsar`; `null` for an unknown code. `subdivisionContainer(code)` returns the unique container of a subdivision (`usak` → `US`; `azbab` → `aznx`; `aznx` → `AZ`; `null` for a code no container carries) and `subdivisionContainment()` the whole 413-container map (5,046 subdivisions). Fixture to rhoella-cldr v0.2.31; the napi addon through the Rust core 0.3.44; the 5,464-case oracle (`test_subdivision_containment.ts`) pins the surface.

## [v0.3.43](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.43) — 2026-12-18

The Windows time zone mapping (rhoella/rhoella#224): `windowsZone(windowsId, territory = "001")` returns the IANA time zone ids for the territory — the zone's territory entry when present (`Eastern Standard Time` / `CA` → `America/Toronto`, `America/Iqaluit`; `US` → `America/New_York`, `America/Detroit`, …), else the `001` default (`Eastern Standard Time` → `America/New_York`); `null` for an unknown Windows zone name. `windowsZones()` returns the whole 142-zone registry (505 territory entries), and `windowsZoneName(ianaId)` the reverse — the Windows zone name for an IANA id (`America/New_York` → `Eastern Standard Time`; `null` unknown). Fixture to rhoella-cldr v0.2.30; the napi addon through the Rust core 0.3.43; the 1,102-case oracle (`test_windows_zones.ts`) pins the surface.

## [v0.3.42](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.42) — 2026-12-18

The territory containment (rhoella/rhoella#221): `territoryContainment(code)` returns the container record — `contains`, the `grouping` / `deprecated` status child lists and `is_grouping` on the six grouping containers (`003`, `202`, `419`, `EU`, `EZ`, `UN`) — from the 35-container hierarchy (`001` World → `019 002 150 142 009`; `021` Northern America → `BM CA GL PM US`); `territoryContains(code)` returns its `contains` list; `territoryContainers(code)` the inverse — the containers whose `contains` lists include the code, sorted (`US` → `021`, `UN`; `005` → `019`, `419`). Fixture to rhoella-cldr v0.2.29; the napi addon through the Rust core 0.3.42; the 371-case oracle (`test_territory_containment.ts`) pins the surface.

## [v0.3.41](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.41) — 2026-12-17

The numbering systems (rhoella/rhoella#218): `numberingSystem(code)` returns the registry record — `{type: "numeric", digits: "0123456789"}` (`latn`, `arab` → `٠١٢٣٤٥٦٧٨٩`, the astral-plane systems `adlm`/`ahom`/…) or `{type: "algorithmic", rules: "roman-upper"}` (`roman`, `hans` → `zh/SpelloutRules/spellout-cardinal`, …) — from the 97-system registry (`numberingSystems()`: 78 numeric, 19 algorithmic); `defaultNumberingSystem(locale)` returns the locale's default numbering-system id (`bn` → `beng`, `fa` → `arabext`, `mr` → `deva`, `my` → `mymr`; others `latn`) and `otherNumberingSystems(locale)` the `native`/`traditional`/`finance` map (`zh` → native `hanidec`, traditional `hans`, finance `hansfin`) — through the subtag ladder, `null` for unknown. Fixture to rhoella-cldr v0.2.28; the napi addon through the Rust core 0.3.41; the 312-case oracle (`test_numbering_systems.ts`) pins the surface.

## [v0.3.40](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.40) — 2026-12-17

The locale aliases (rhoella/rhoella#215): `canonicalLocale(locale = "en-US")` returns the canonicalized locale id per TR35 Annex C — the canonical syntax (case, variant order, the initial script subtag), the BCP47 legacy-rule replacement (`i-mingo` → `see-x-i-mingo`, `zh-cmn-Hans` → `zh-Hans`, `no-bok` → `nb`), the ordered Alias Rules loop (`iw` → `he`, `sh` → `sr-Latn`, `en-UK` → `en-GB`, `zh-guoyu` → `zh`, `heploc` → `alalc97`) and the Territory Exception (a multi-replacement territory resolves via the language's likely territory — `ru-SU` → `ru-RU`, `en-SU` → `en-RU`). Fixture to rhoella-cldr v0.2.27; the napi addon through the Rust core 0.3.40; the 891-case oracle (`test_locale_aliases.ts`) pins the surface.

## [v0.3.39](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.39) — 2026-12-17

The measurement vocabulary (rhoella/rhoella#212): `measurementData(locale = "en-US")` reads the territory-resolved measurementData record — `region`, `measurement_system` (`metric`/`US`/`UK`), `temperature_system` (the temperature-category override where CLDR gives one) and `paper_size` (`A4`/`US-Letter`) — through the locale ladder; null for a locale the package lacks. Fixture to rhoella-cldr v0.2.26; the napi addon through the Rust core 0.3.39; the 105-case oracle (`test_measurement_data.ts`) pins the surfaces.

## [v0.3.38](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.38) — 2026-12-17

The likely subtags (rhoella/rhoella#209): `maximizeLocale(locale = "en-US")` returns TR35's Add Likely Subtags — the most likely full lang-Script-Region form (`zh-TW` → `zh-Hant-TW`, `und-Arab-AF` → `fa-Arab-AF`, `en-ZZ` → `en-Latn-US`; null when no lookup entry matches) — and `minimizeLocale(locale = "en-US", favor = "region")` the reverse (Remove Likely Subtags; `"script"` flips the trial order; an unknown favor is loud). Fixture to rhoella-cldr v0.2.25; the napi addon through the Rust core 0.3.38; the 1,156-case oracle (`test_likely_subtags.ts`) pins the surfaces.

## [v0.3.37](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.37) — 2026-12-17

The parent locales (rhoella/rhoella#206): `parentLocale(locale = "en-US")` returns the CLDR parent of a locale per the TR35 inheritance — the explicit parentLocale override when one is registered (`en-AU` → `en-001`, `zh-Hant-MO` → `zh-Hant-HK`, `hi-Latn` → `en-IN`), else the nonlikelyScript rule (`ru-Latn` → `und`), else the default truncation (`en-Latn-US` → `en-Latn`, `en` → `und`); always a string. `collationParent(locale)` reads the collation-component overrides (`yue` → `zh-Hant`) or null. Fixture to rhoella-cldr v0.2.24; the napi addon through the Rust core 0.3.37; the 359-case oracle (`test_parent_locales.ts`) pins the surfaces.

## [v0.3.36](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.36) — 2026-12-17

The unit preferences (rhoella/rhoella#202): `unitPreferences(locale = "en-US")` reads the territory-resolved record — category → usage → ranked unit list (`{unit, geq}`) — for 15 categories and 41 category-usage pairs, and `unitPreference(category, locale = "en-US", usage = "default")` returns one ranked list. A usage name the record lacks truncates at the last dash toward `"default"` (TR35: `land-agriculture-grain` → `land`); an unknown category is loud; an unknown locale is null. Fixture to rhoella-cldr v0.2.23; the napi addon through the Rust core 0.3.36; the 3,972-case oracle (`test_unit_preferences.ts`) pins the surfaces.

## [v0.3.35](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.35) — 2026-12-17

The day-period rules (rhoella/rhoella#199): `dayPeriodRules(locale = "en-US")` reads the `{format, selection}` rule table record, and `dayPeriod(time, locale = "en-US", type = "format")` maps a `"HH:MM"` 24-hour time to its day period — the fixed `at` points first (noon, midnight), then the covering `from`/`before` interval (midnight-spanning allowed); a locale without a rule table (or an unknown locale) takes the TR35 fallback: `am` before 12:00, `pm` from 12:00. Fixture to rhoella-cldr v0.2.22; the napi addon through the Rust core 0.3.35; the 1,523-case oracle (`test_day_periods.ts`) pins the surfaces.

## [v0.3.34](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.34) — 2026-12-17

The supplemental calendar vocabulary (rhoella/rhoella#196): `calendarPreference(locale = "en-US")` reads the territory's ordered list of commonly used CLDR calendars, and `timeData(locale = "en-US")` reads the hour-cycle preference record — `preferred` (the `j` symbol's hour cycle) and `allowed` (the tokens in preference order). Null for a locale the package lacks. Fixture to rhoella-cldr v0.2.21; the napi addon through the Rust core 0.3.34; the 210-case oracle (`test_calendar_supplemental.ts`) pins the surfaces.

## [v0.3.33](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.33) — 2026-12-16

The currency fraction metadata (rhoella/rhoella#193): `currencyFraction(code)` reads the resolved fraction record for a currency — `digits`, `rounding`, `cash_digits`, `cash_rounding` (TR35's defaults applied: the cash fields fall to the regular values). A code the table does not list falls to the default record (digits 2, rounding 0); never null. Fixture to rhoella-cldr v0.2.20; the napi addon through the Rust core 0.3.33; the 82-case oracle (`test_currency_fractions.ts`) pins the surface.

## [v0.3.32](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.32) — 2026-12-16

The week data vocabulary (rhoella/rhoella#190): `weekData(locale = "en-US")` reads the resolved weekData record for a locale — `region` (the explicit region subtag, else the likelySubtags region, else `001`), `first_day`, `min_days`, `weekend_start`, `weekend_end` (the territory tables over the `001` defaults) and `week_of_preference` (the language-keyed designation order). Null for a locale the package lacks. Fixture to rhoella-cldr v0.2.19; the napi addon through the Rust core 0.3.32; the 105-case oracle (`test_week_data.ts`) pins the surface.

## [v0.3.31](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.31) — 2026-12-16

The plural ranges vocabulary (rhoella/rhoella#187): `pluralRange(start, end, locale = "en-US")` reads the TR35 plural-ranges table — a <start, end> plural-category pair maps to the category of the range ("1–2 days": one+other → other in en; ru one+few → few). Each of start/end is a number (the category derives through the plural rules) or a category name; a pair the table omits — or a locale the table lacks — falls to the TR35 default: the end category. Never null; an unknown category name throws `CldrError`. Fixture to rhoella-cldr v0.2.18; the napi addon through the Rust core 0.3.31; the 4,932-case oracle (`test_plural_ranges.ts`) pins the surface.

## [v0.3.30](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.30) — 2026-12-16

The time zone names vocabulary (rhoella/rhoella#184): `timeZoneName(zone, locale = "en-US", width = "long", kind = "generic")` — the zone's own table name when the locale carries one (CLDR 49: Etc/UTC), else the name of the zone's current metazone; `timeZoneExemplarCity(zone, locale?)`; `metazoneName(metazone, locale?, width?, kind?)`; `timeZoneFormats(locale?)` (the eight format templates); and `timeZoneMetazone(zone)` (the derived current zone → metazone map, 415 zones). Widths `long`/`short`, kinds `generic`/`standard`/`daylight`; an unknown width or kind throws `CldrError`, an unknown zone/locale/metazone stays null. Fixture to rhoella-cldr v0.2.17; the napi addon through the Rust core 0.3.30; the 8,197-case oracle (`test_time_zones.ts`) pins the surface.

## [v0.3.29](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.29) — 2026-12-16

The non-gregorian calendars (rhoella/rhoella#169): `calendarSymbols(locale, calendar = "gregorian")` reads any of the seventeen baked CLDR calendars — gregorian plus the sixteen non-gregorian calendars (`buddhist`, `chinese`, `coptic`, `dangi`, `ethiopic`, `ethiopic-amete-alem`, `hebrew`, `indian`, `islamic`, `islamic-civil`, `islamic-rgsa`, `islamic-tbla`, `islamic-umalqura`, `japanese`, `persian`, `roc`) — each a months/days/dayPeriods/quarters/eras table; the default stays gregorian. An unknown calendar name throws `CldrError` (`unknown calendar "mayan" (gregorian, …)`); a locale the package lacks stays null. Fixture to rhoella-cldr v0.2.16; the napi addon through the Rust core 0.3.29; the 1,836-case oracle (`test_calendar.ts`) pins the surface.

## [v0.3.28](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.28) — 2026-12-15

The RBNF fraction subset (rhoella/rhoella#170): `spellout` / `ordinal` accept decimals (canonical decimal text or a finite float) via the evaluator's fraction rules — the `x.x` improper and `0.x` proper rules render the integral part, the fraction digits, decimal patterns and referenced fraction rule sets; a ruleset with no fraction rule is loud (`no fraction rule for … in … (x.x, 0.x or x.0)`). The napi addon builds against the Rust core 0.3.28; the 5,360-case oracle (`test_rbnf_fractions.ts`) pins the surface.

## [v0.3.27](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.27) — 2026-12-15

The composed-unit vocabulary (rhoella/rhoella#168): `unitSequence(items, locale, form)` composes already-localized unit quantities over the locale's unit listPattern at the width the form names (long → `unit`, short → `unit-short`, narrow → `unit-narrow`; the list law's `", "` join on a locale miss); `durationPattern(kind, locale)` reads the durationUnit patterns (hm/hms/ms → “h:mm”/“h:mm:ss”/“m:ss”); `coordinateUnitName(locale, form)` and `coordinateUnitPattern(direction, locale, form)` read the coordinateUnit display names and the east/north/south/west templates. Quiet null lookups; loud for an unknown form, duration type, or direction. Fixture to rhoella-cldr v0.2.15; the napi addon through the Rust core 0.3.27; the 882-case oracle (`test_mixed_units.ts`). Also fixes the pure `Cldr.list` style guard (short/narrow) and wires the missed wave tests (date intervals, list styles, display kinds, number format) into `npm test`.

## [v0.3.26](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.26) — 2026-12-15

The display-name setting vocabulary (rhoella/rhoella#171): `displayName` gains the `key`/`type` kinds (BCP 47 extension-key names; compound `key@value` type names through the nested types map) and `codePattern(kind, locale)` reads the “Language: {0}” templates — the `{0}` stays the host’s to fill. Quiet null lookups; loud for an unknown kind. Fixture to rhoella-cldr v0.2.14; the napi addon through the Rust core 0.3.26; the 306-case oracle (`test_display_kinds.ts`).

## [v0.3.25](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.25) — 2026-12-15

The list-pattern width variants (rhoella/rhoella#167): `list(items, { locale, conj, style })` accepts `style: "short"` / `"narrow"` beside `"standard"` — CLDR's width tables (`"A, B, & C"` for en standard-short; ja's corner comma survives its short form), with a locale lacking the variant falling to the conjunction's base type, then to the bare `", "` join. The loud contract widens in place. Fixture to rhoella-cldr v0.2.13; the napi addon through the Rust core 0.3.25; the 855-case oracle (`test_list_styles.ts`).

## [v0.3.24](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.24) — 2026-12-15

The date interval formats (rhoella/rhoella#166): `dateIntervalPatterns(locale, skeleton)`, `dateIntervalPattern(locale, skeleton, greatestDifference)` (a difference the skeleton lacks resolves to the locale's `intervalFormatFallback`), and `intervalFormatFallback(locale)` — the pure reader over the bundled fixture (synced to rhoella-cldr v0.2.12, 935 artifacts) and the napi exports through the Rust core 0.3.24, both pinned by the 1,692-case oracle (`test_date_intervals.ts`).

## [v0.3.23](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.23) — 2026-12-14

Exposes `punctuationResolve(locale, script?, region?)` and `punctuationMetadata(locale, script?, region?)` (rhoella/rhoella#162): silent-null structural identity resolution over the bundled profiles — the tag's own script/country win, then the region argument (bare ISO 3166-1 / UN M.49 code or a full tag), then a bare script argument; a single country-agnostic candidate resolves whether or not a script was stated; ambiguous and script-crossing tags return `null` without raising or warning.

## [v0.3.22](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.22) — 2026-12-14

Regenerates the bundled punctuation family from `rhoella-testsuite v0.1.17` (`rhoella/rhoella#162`): adds the `reading_comma` role across all 11 profiles and updates scriptful `structured_match` lookup vectors.

## [v0.3.21](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.21) — 2026-12-14

Re-embeds the bundled punctuation family (`src/punctuation-data.ts`) from `rhoella-testsuite v0.1.16` (`rhoella/rhoella#158`): every profile variant binds the full consumer role vocabulary explicitly (`pause`, `range`, `dash`, `ellipsis`, `boundary_spacing`) with explicit `null` wherever a tradition lacks a construct.

## [v0.3.20](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.20) — 2026-12-13

The calendar and number families **complete** (rhoella-cldr 0.2.11): `calendarSymbols` gains **quarters** (format wide/abbreviated) and **eras** (wide/abbreviated/narrow) — the accessor is the raw table, so the keys flow through unchanged; the derived `numberFormat` record gains **`patterns.percent`** and **`patterns.currency`** (the standard patterns; fr's narrow-space percent and suffix currency baked verbatim; the `¤` placeholder stays the host's to fill) — completing the plurimath migration's reader surface (rhoella-cldr#1). `test_number_format.ts` consumes the reference's 25-record oracle; the napi core moves to rhoella **0.3.20**; the shared cldr-oracle's calendar section regenerates to the widened tables.

The pause role vocabulary completes (rhoella#134, rhoella-testsuite **v0.1.15**): the bundled punctuation family re-embeds — every profile's every variant binds the full core set (`clause_boundary`, `parallel_clauses`, `word_boundary`, `enumerated_items`, `itemized_items`) with the running/itemized enumeration split. The lookup vectors' digests move with it. CI pins the snapshot at v0.1.15.

## [v0.3.19](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.19) — 2026-12-13

The relative-date vocabulary: `dateFieldName`, `relativeDate` and `relativeTimePattern` read the sealed package's new `date-fields/<locale>.json` family (rhoella-cldr **0.2.10**) — field display names ("day" / "jour"), the exact relatives ("today" / "yesterday" / "tomorrow"; fr reaches ±2 with "avant-hier" and "après-demain"), and the future/past relative-time patterns ("in {0} days" / "{0} days ago", per plural category). Rhoella owns the PATTERNS: a relative-time pattern's `{0}` stays the host's to fill. A locale the package lacks is `null` through the subtag ladder; an unknown field, category or direction is a loud CldrError; an offset the locale lacks an exact form for is a lookup miss; and a field that structurally carries no relative-time patterns (weekday is name-only in CLDR) is loud, never silently empty.

The napi binding moves from rhoella 0.3.18 to **0.3.19** and gains the three functions; the routing table carries them and the parity test asserts it. The new `test_date_fields.ts` runs the 2,958-case oracle generated by the reference's `tools/date_fields_oracle.rb`. Fixtures re-sync to the v0.2.10 bake.

## [v0.3.18](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.18) — 2026-12-13

The date/time format patterns: `datePattern(locale, kind, format)` and `dateSkeleton(locale, skeleton)` read the sealed package's new `date-formats/<locale>.json` family (rhoella-cldr **0.2.9**) — the twelve standard patterns (date / time / datetime × full / long / medium / short) and the `availableFormats` skeleton map ("yMd" → "M/d/y", ICU's skeleton API surface). Rhoella owns the PATTERNS: a datetime pattern composes date and time through `{1}`/`{0}`, which stay the host's to fill. A locale the package lacks is `null` through the subtag ladder; an unknown kind or width is a loud CldrError.

The napi binding moves from rhoella 0.3.17 to **0.3.18** and gains the two functions; the routing table carries them and the parity test asserts it. The new `test_date_formats.ts` runs the 625-case oracle generated by the reference's `tools/date_formats_oracle.rb`. Fixtures re-sync to the v0.2.9 bake.

## [v0.3.17](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.17) — 2026-12-13

The currency vocabulary: `currencyName`, `currencySymbol` and `currencyPattern` read the sealed package's new `currencies/<locale>.json` family (rhoella-cldr **0.2.8**, 306 ISO-4217 codes per locale) — display names ("dollar des États-Unis"), the standard and narrow symbols ("$US" / "$"), and the per-plural-category amount patterns composed as `{0} <name>`. The units family's contract holds: the `{0}` stays the host's to fill, a locale the package lacks is `null` through the subtag ladder, and an unknown form or category and a currency the package does not carry are loud CldrErrors. CLDR's own symbol fallback laws apply: a missing narrow symbol takes the standard one, and a currency CLDR ships no symbol for (TRY and RUB lost theirs) resolves to its ISO-4217 code, as ICU does.

The napi binding moves from rhoella 0.3.16 to **0.3.17** and gains the three functions; the routing table carries them and the parity test asserts it. The new `test_currency.ts` runs the 3,900-case oracle generated by the reference's `tools/currency_oracle.rb`. Fixtures re-sync to the v0.2.8 bake.

## [v0.3.16](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.16) — 2026-12-12

The RBNF ruleset surface: `rbnfRulesets(locale)` discovers what a locale's baked rules carry — the public rulesets (the single-`%` entries of SpelloutRules/OrdinalRules with the prefix stripped, the names `spellout`/`ordinal` accept) and the roles map (the citation cardinal/ordinal, null where CLDR has none). Private `%%` rulesets stay out. A locale the package lacks raises CldrError; a fractional number carries the reference's message ("not an integer: 1.5" — the pure evaluator and the host pre-check agree, and the host pre-check keeps the native lane loud instead of a driver conversion error). The napi binding moves from rhoella 0.3.15 to **0.3.16** and gains `cldrRbnfRulesets` — and `cldrDelimiters`, so the delimiters family finally routes native too.

The new oracle (`test_rbnf.ts`, 14,920 cases from the reference's `tools/rbnf_oracle.rb`) matches the reference across all 90 baked rbnf locales. This release also **fixes the units routing defect shipped in 0.3.15**: the host guards checked `native.unitName` where the napi macro exports `cldrUnitName` — the units (and delimiters) host exports silently ran the pure reader even with the addon built. The fix is structural: one routing table (`NATIVE_CLDR_METHODS` in `src/native.ts`) is the single source of guard names, and the parity test asserts every entry exists on the built addon — a drifted name can no longer hide.

## [v0.3.15](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.15) — 2026-12-12

The units vocabulary lands: `unitName`, `unitPattern` and `unitCompoundPattern` expose the sealed package's `units/<locale>.json` — unit display names across the long/short/narrow forms, per-count patterns whose count derives the plural category through the package's rules (a numeric or string count, or a direct category name), and the per/times/power2/power3 compound patterns (the powers counted). The subtag ladder resolves through `inherited_from`; a locale the package lacks is `null` (`no` → `null` — the package carries nb), while an unknown form, compound, category, or a unit the package does not carry is a loud `CldrError` — no English fallback. The napi binding moves from rhoella 0.3.14 to **0.3.15** and gains the three functions; the pure readers, the host routing and the binding are all covered by the new 7,882-case oracle suite (`test_units.ts`, generated by the reference's `tools/units_oracle.rb`) plus the binding-vs-host battery in `test_native_cldr.ts`. Fixtures re-sync to rhoella-cldr v0.2.7.

## [v0.3.14](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.14) — 2026-12-12

The error vectors pin the MESSAGE (rhoella-testsuite **v0.1.14**): `error_message` beside the class in `core.json` and `errors.json`, with three reachable cases — an unknown attribute, a missing attribute reference and the budget bomb — and this leg's parity harness compares the text and passes the attribute (65 cases).

The native lane carries it too: the **napi binding no longer doubles the error prefix** ("Kind: Kind: message" — its `format!` fed `Display`, which already carries the kind), and the host classifies the native error text by kind (ParseError/ResolutionError/FunctionError/CldrError) with the bare message, byte-identical with the pure path. CI pins the snapshot at v0.1.14.

## [v0.3.13](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.13) — 2026-12-12

The surrogate-straddle vectors join the parity suite (rhoella-testsuite **v0.1.13**): pairs of UTF-16 surrogate halves split across two adjacent placeables render the astral emoji — the pure core has always paired them, and the napi crate moves from rhoella 0.3.13 to **0.3.14** so the native lane does too (the core flushed its run per placeable; rhoella-rs#38). CI pins the snapshot at v0.1.13.

## [v0.3.12](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.12) — 2026-12-12

The parse errors carry the reference's wording and window: every positional message says `at` where this leg said `near`, and the context counts code points — ten back, twenty forward — exactly as the reference counts characters (an astral character is one). The napi crate moves from rhoella 0.3.9 to **0.3.13**, so the native lane carries the same fix (and the core's single-pass parse) — rhoella-rs#35 found the drift through the Ruby gem's native lane.

The gate: `test_parse_errors.ts` consumes the new `parse-errors.json` vectors (rhoella-testsuite **v0.1.12**) — 40 raw-pattern cases with the reference's exact error text and the argument-grammar value cases; the class-only error vectors had let the wording drift unnoticed.

## [v0.3.11](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.11) — 2026-12-11

The audit corrections wave: the regenerated `punctuation-data.ts` carries the 2026-12-11 source audit's four profile corrections — the deu separator's fabricated DIN section number removed, the deu number-grouping note recording DIN's spaces-for-quantities / points-for-money practice beside the CLDR point, the est profile dropping the false engine-overlay baseline (no i18n-et exists; prescribed from ÕS/EKI), and the rus quote note carrying the Rules § 193 handwritten-vs-printed nuance. Vendors the testsuite snapshot v0.1.11; no API change.

## [v0.3.10](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.10) — 2026-12-11

The eleven-profile punctuation wave: `deu-Latn` and the ITU official languages (`ara-Arab`, `fra-Latn`, `rus-Cyrl`, `spa-Latn`) and `est-Latn` join the embedded family — the full 20-construct inventory with per-construct authorities, and the lookup vectors at 47 lanes verified against the vendored snapshot v0.1.10.

## [v0.3.9](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.9) — 2026-12-11

The TypeScript leg of the context wave (#28): `Bundle#hasMessage`, the Overriding ruling (a duplicate id or registration records an error and the first definition wins), Parser error records with attribute-level recovery, and the `useIsolating` option — the reference's U+2068/U+2069 isolation semantics ported into the pure core, with the native lane standing down for isolated bundles. The argument grammar gains nested function calls and member references; the public `format()` gains the options bag the reference contract carries.

The behavior runner is a full mirror of the reference runner — no more wholesale suite skips: **172 asserts passing, 7 skipped**, exactly the reference. The napi crate moves from rhoella 0.3.2 to 0.3.9 so the native lane carries the same semantics; vendors the testsuite snapshot v0.1.9.

## [v0.3.8](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.8) — 2026-12-10

The exact-tag `buildAliases` helper in the punctuation loader had no caller — resolution goes through the seal's legacy map and `structuredMatch`, whose `buildLanguageAliases` reads the verified profiles directly (#26). No behavior change: the suite and the ESM/CJS build stay green.

## [v0.3.7](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.7) — 2026-12-09

The per-locale **CLDR delimiters** surface joins the TypeScript engine (rhoella-cldr 0.2.7, rhoella#93's follow-up): `rhoella.delimiters(locale)` / `Cldr.delimiters` — quotation_start/end and alternate_quotation_start/end, read through the seal; null for locales the package lacks (the fallback law). The native bundle predates the family — when the method is absent, the pure reader serves the surface.

The tests' cldr fixture gains the delimiters family (97 artifacts sealed into the fixture manifest alongside the 353) and the test asserts the CLDR 49 en bytes through the seal.

## [v0.3.6](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.6) — 2026-12-09

The punctuation profiles re-key to **written-language codes** (ISO 24229): `jpn-Jpan`, `zho-Hans`, `zho-Hant-TW`, `zho-Hant-HK`, `eng-Latn`. The loader resolves by **components** — the exact key → the seal's legacy map (whole conversion with a console warning; a Hant tag can never inherit the Simplified mapping) → the structured match (language, script EXACTLY, country refining first; the bare language/script and the ambiguous region are the named misses).

The document override tier joins: `new Bundle({ punctuation overrides })` via `punctuationProfile(locale, variant?, overrides?)` — a String selects a whole form from the construct's own forms map, an object merges structurally, and anything else is the loud `PunctuationError`. The materialize step flattens each construct's default form at load.

The vectors ride the new identity: 24 lookup lanes. **133 pass / 46 skipped**, matching the other runners (rhoella-testsuite v0.1.8).

## [v0.3.4](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.4) — 2026-12-08

The bundle-level **transform** option joins the TypeScript engine (rhoella#93's conformance wave): `new Bundle({ transform })` — a callable applied to the pattern's TEXT elements at format time, never to string literals, number literals, variables, function results or variant keys. The merged text run carries its string-literal segments as spans (unit space, mapped through the surrogate-pair decode into decoded-char space; a pair straddling a text↔literal boundary belongs to the span it starts in).

Default: no transform, no behavior change — parity 39, api 20, cldr 71, display names 688 green. The behavior suite's last skip class is closed: **133 pass / 46 skipped**, matching the Rust and Python runners (rhoella-testsuite v0.1.7).

## [v0.3.3](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.3) — 2026-12-08

The construct-typed punctuation profiles join the TypeScript engine (rhoella#93): `rhoella.punctuation(locale, variant?)` plus `punctuationLocales/Variants/Profile/Verify` and the canonical-JSON serializer/digest pair. The family embeds as exact-byte string literals (`src/punctuation-data.ts`, generated by `scripts/gen-punctuation-data.mjs` from the suite snapshot), so the pure-TS core stays wasm-ready; every file is checksum-verified against the family's own seal on load, and a miss is the named `PunctuationError`, never a silent fallback.

The vectors reproduce byte-for-byte against the Ruby reference's digests (compact separators, keys sorted recursively — cross-checked across the Ruby, Rust and Python serializers). The bundled family equals the vendored suite snapshot (rhoella-testsuite v0.1.6): ja, zh-CN, zho-Hant-TW and zho-Hant-HK.

## [v0.3.2](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.2) — 2026-12-07

The browser artifact ships. `rhoella/browser` is one ESM file of the pure engine — built by the package's `prepack` and importable from a browser or a CDN — with the napi loader replaced by a stub that throws the same error the real loader throws without a built addon, so every call site takes the pure path exactly as it does in Node without the addon.

The rhoella.github.io playground now vendors this released artifact instead of a hand copy of the source.

**Full Changelog**: https://github.com/rhoella/rhoella-ts/compare/v0.3.1...v0.3.2

## [v0.3.1](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.1) — 2026-12-07

The shared core's CLDR surface is bound for node, and the public TypeScript API now runs on that core whenever a data package is wired — the pure-TS readers stay as the fallback.

### Added

- The napi CLDR surface: release, locales, verify, plural rules/category, calendar symbols, list patterns and `list`, number symbols and format, RBNF, display names, spellout, ordinal (rhoella/rhoella#31), with a parity gate against the pure readers on every baked locale.
- The locale-aware raw format and its full options (locale + isolation), bound from the core's `format_with_locale` / `format_with_options`.
- `NativeBundle` (`addResource`, `format`, `setLocale`) over the core's default registry, and the public `Bundle` routed through it when a data package is wired.

### Changed

- With a package wired (`useNativeCldrData("<dir>")`, `useNodeCldrData("<dir>")` from `rhoella/node`, `RHOELLA_CLDR_DATA`, or the installed `rhoella-cldr`), the CLDR functions and default `Bundle` instances call the native core; registered callables, non-default options and array/object variables stay on the pure readers. Native errors re-raise as `CldrError`.

### Compatibility

No API change for callers not wiring a package: the pure readers behave as in 0.3.0.

**Full Changelog**: https://github.com/rhoella/rhoella-ts/compare/v0.3.0...v0.3.1

## [v0.3.0](https://github.com/rhoella/rhoella-ts/releases/tag/v0.3.0) — 2026-12-04

### Removed (rhoella/rhoella#36)

- The napi `renderNumber` / `renderNumberDelta` / `setProfilesDataDir` functions, `src/number_profiles.ts`, `test_profiles.ts`, and `fixtures/profiles/**`.

Numbers render in plurimath; the package keeps the pure engine, the CLDR readers (plural categories, spellout/ordinal, list, calendar symbols, number config, display names), and the core collation binding.

## [v0.2.2](https://github.com/rhoella/rhoella-ts/releases/tag/v0.2.2) — 2026-12-04

### Added

- **Collation tailorings** (rhoella/rhoella#38): `collationSortKey(input, locale?)` / `collationCompare(a, b, locale?)` through the napi binding over the Rust core 0.2.3 — 58 keys across 13 locales byte-identical to the Ruby reference.
- **Display names** (rhoella/rhoella#39): `displayName(code, locale?, kind?)` in the pure-TS CLDR reader — 688 Ruby-reference oracle cases match.

Data package: `rhoella-cldr` 0.2.4 on npm.

## [v0.2.1](https://github.com/rhoella/rhoella-ts/releases/tag/v0.2.1) — 2026-12-03

- `numberFormat(locale)`: the CLDR number config with the grouping sizes read off the decimal pattern (`primary` / `secondary`) and `minimum_grouping_digits` as a number — equal JSON to the Ruby reference. `numberSymbols` is unchanged. (#35)
- `renderNumber`, `renderNumberDelta` and `setProfilesDataDir` (src/number_profiles.ts) warn: number rendering lives in plurimath; removal follows in a later release. (#36)

Published to npm with provenance. As with 0.2.0, the tarball carries the pure-TypeScript engine and CLDR readers; the napi binary is not bundled yet.

## [v0.2.0](https://github.com/rhoella/rhoella-ts/releases/tag/v0.2.0) — 2026-12-03

The localization engine for normative publishing — the Fluent engine plus the collation and number-profile surfaces (rhoella#27/#30/#31).

- Published through npm Trusted Publishing with signed provenance (SLSA v1); shasum bb38468a5b726dee1f61d792f55999c72c143773, 52 files.
- `collationCompare` / `collationSortKey`: the UTS#10 comparator over the sealed root table (rhoella-cldr 0.2.2+), gate-verified against the normative UCA-16 CollationTest — 206,311 pairs, all ordered; `setCldrDataDir` points the core at the sealed package.
- `renderNumber` / `renderNumberDelta`: the number-profile interpreter with inline format deltas (plurimath#652).

**This tarball carries no native addon yet.** The Rust core surfaces load from a platform binary that the compiled-binaries packaging slice (the napi prebuild matrix) will add; until then they fail loudly naming the build (`npm run build:napi`), and the pure-JS Fluent engine — `Bundle`, `format`, `loadResource` — is fully functional. The Ruby and Python legs carry the same engine with their native builds.

