# Changelog

Every notable change is documented here, newest first. The GitHub
Release objects are the canonical record — this file mirrors them
(rhoella/rhoella-ts).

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

