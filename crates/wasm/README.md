# rhoella/wasm — the WebAssembly core

The rhoella localization engine compiled to WebAssembly with wasm-bindgen —
the same Rust core the native binding calls, for browsers and edge runtimes:
Fluent (FTL) bundles, the full MessageFormat 2 specification, and the CLDR
locale surface over a host-supplied sealed package.

It ships inside the `rhoella` npm package as the `rhoella/wasm` export
(`dist/wasm/` in the tarball, built from `crates/wasm` in
[rhoella/rhoella-ts](https://github.com/rhoella/rhoella-ts) during `prepack`),
with the verified browser loader beside it as `rhoella/wasm-cldr`.

## Usage

```js
import init, { WasmBundle, mf2_format } from "rhoella/wasm";

await init(); // fetch the wasm

const bundle = new WasmBundle("en-US");
bundle.add_resource("hello = Hello, { $name }!");
bundle.format("hello", null, { name: "world" }); // "Hello, world!"

mf2_format("hello {$place}", { place: "world" }, "en-US"); // "hello \u2068world\u2069"
```

### The CLDR locale surface (rhoella/rhoella-ts#109)

There is no filesystem in the browser: the sealed CLDR package arrives as
text. `set_cldr_manifest(manifestText)` attaches the manifest, and
`add_cldr_artifact(path, text)` registers each artifact's JSON by its
manifest path. The core checksum-verifies every read against the manifest
seal (a missing artifact is a `CldrError`; a tampered one a checksum
mismatch). Over that package the wasm module exports the CLDR locale
functions — the same `rhoella::cldr_data` functions the native bindings and
the pure TypeScript reader carry:

```js
import init, * as wasm from "rhoella/wasm";
import { WasmCldrLoader } from "rhoella/wasm-cldr";

await init();
const loader = await WasmCldrLoader.create({ wasm, baseUrl: "/cldr/" });
await loader.load(["en-US", "ja"], ["plural", "list", "number", "display-names"]);

wasm.plural_category("1", "en-US"); // "one"
wasm.display_name("de", "ja"); // "ドイツ語"
wasm.number_format("ja"); // the number config record (a plain JS object)
```

`rhoella/wasm-cldr` fetches ONLY the artifacts the named locales and families
need — the root singletons a family reads (`plural-rules.json`,
`list-patterns.json`, `number-symbols.json`, …) plus each locale's own
artifact (`units/ja.json`, `display-names/ja.json`, …), resolved through the
same subtag ladder the core uses — verifies each artifact's SHA-256 (and
byte length) against the manifest seal with WebCrypto BEFORE handing it to
`add_cldr_artifact`, and throws `CldrSealError` on a mismatch (the artifact
never reaches the engine). Loading is lazy per locale: `loadLocale("ja",
["units"])` fetches `units/ja.json` alone. No 87 MiB download.

The families (`CLDR_FAMILIES`, `DEFAULT_FAMILIES = load()`'s default):
`plural`, `plural-range`, `list`, `number`, `number-patterns`,
`numbering-systems`, `compact-decimals`, `currency-supplemental`, `week`,
`locale`, `language-matching`, `layout`, `measurement`, `day-period`,
`unit-preferences`, `calendar-preferences`, `time-data`,
`time-zone-metazones`, `subdivision-names`, `subdivision-containment`,
`territory-containment`, `windows-zones`, `character-fallbacks`,
`grammatical`, `bcp47`, `extensions`, `segmentation` (the CLDR segmentation
rules and Unicode property tables, plus `break-dfa.json` — the core's
break-DFA fast path), `transforms` (the CLDR transform rules and Unicode
properties, plus `normalization.json`, the pure-TS reader's NFC/NFD tables —
the wasm core carries compiled normalization tables), `unit-conversion`
(the conversion tables plus `unit-preferences.json` for the preferred-unit
lookup), and the per-locale directories
`display-names`, `units`, `currencies`, `date-formats`, `date-fields`,
`date-intervals`, `calendars`, `delimiters`, `rbnf`, `time-zones`,
`person-names`, `annotations`, `annotations-derived`, `collation`.

The wasm leg reads the JSON artifacts (the text seam): the full package's
baked binaries (`collation/root.bin`, `units/en.bin`, …) are not consumed
and a subset carries none. Build a small sealed subset for a demo page with
`scripts/build-cldr-subset.mjs`:

```sh
node scripts/build-cldr-subset.mjs --source <sealed-package-dir> --out <dir> \
  --locales en,de,fr,ja,en-US \
  --families display-names,units,currencies,date-formats,date-fields,date-intervals,calendars,rbnf \
  --roots plural-rules.json,plural-ranges.json,list-patterns.json,number-symbols.json,week-data.json,locale-aliases.json,likely-subtags.json,language-matching.json,layout.json
```

The subset's `manifest.json` lists only the included artifacts with their
seals; `--check` compares a committed subset directory with what would be
built.

## API

- `WasmBundle(locale)` — `add_resource(source)`, `format(id, attribute, vars)`
  (string vars map; returns the rendered string, `null` for a no-value
  message), `has_message(id)`, `message_ids()` (every accepted entry's id in
  first-seen order; terms keep their leading `-`), `message_attributes(id)`
  (the message's sorted attribute names), `errors()` (`[{ type, desc }]`).
- `mf2_format(source, params, locale)` — a MessageFormat 2 message under the
  Default Bidi Strategy (string results carry FSI…PDI marks in an LTR
  message; `\u2068`/`\u2069` above). `params` values are strings, numbers or
  booleans. Malformed messages throw the syntax error; invalid ones the
  data-model error.
- `mf2_format_with(source, params, locale, bidiIsolation)` — `{ text, errors }`:
  the formatted string plus the recoverable errors (`[{ type, message }]`).
  `bidiIsolation` is `"default"` or `"none"`.
- `mf2_format_parts(source, params, locale, bidiIsolation)` — `{ parts, errors }`:
  the specification's part objects (text, markup, bidiIsolation and one value
  part per expression) plus the errors.
- `set_cldr_manifest(manifestText)` and `add_cldr_artifact(path, text)` — the
  sealed CLDR package from host strings (there is no filesystem in the
  browser). With the package attached, Fluent's numeric plural select, MF2's
  `:number` / `:spellout` / `:ordinal` and the CLDR surface below read
  through the CLDR data; reads stay checksum-verified against the manifest
  seal.

### CLDR exports

Optional arguments default to the TypeScript lane's defaults (locale
`"en-US"`, form `"long"`, kind `"language"` / `"date"`, width `"long"`, …).
Errors are thrown strings in the core's Display form (`"CldrError: …"`, the
same convention as `mf2_format`'s `"ParseError: …"`). Object results are
plain JS objects (`null` for a miss), `collation_sort_key` returns a
`Uint8Array`, `collation_search` returns `[start, end]` (code-point offsets)
or `null`.

- **Plural** — `plural_category(number, locale?, pluralType?)` (the number is
  text, `"1"` / `"1.5"`; `pluralType` `"cardinal"` or `"ordinal"`),
  `plural_rules(locale, pluralType?)`, `plural_range(start, end, locale?)`.
- **List** — `list(items, locale?, conj?, style?)` (`conj` `"and"` / `"or"` /
  `"unit"`, `style` `"standard"` / `"short"` / `"narrow"`), `list_patterns()`.
- **Display names** — `display_name(code, locale?, kind?)`, `code_pattern(kind,
  locale?)`, `locale_display_pattern(locale?)`, `subdivision_names(locale?)`,
  `subdivision_name(code, locale?)`.
- **Number** — `number_symbols(locale)`, `number_format(locale)`,
  `number_patterns(locale?)`, `number_symbols_for(locale,
  numberingSystem?)`, `compact_decimal_formats(locale?)`,
  `compact_decimal_pattern(locale, magnitude, count?, style?)`,
  `currency_spacing(locale?)`, `numbering_system(code)`,
  `numbering_systems()`, `default_numbering_system(locale?)`,
  `other_numbering_systems(locale?)`.
- **Dates** — `date_pattern(locale, kind?, format?)`, `date_skeleton(locale,
  skeleton)`, `date_interval_patterns(locale, skeleton)`,
  `date_interval_pattern(locale, skeleton, greatestDifference)`,
  `interval_format_fallback(locale)`, `date_field_name(field, locale?)`,
  `relative_date(field, offset, locale?)`, `relative_time_pattern(field,
  count, locale?, direction?)`, `day_period_rules(locale?)`, `day_period(time,
  locale?, type?)`, `calendar_symbols(locale)`, `calendar_symbols_in(locale,
  calendar)`, `calendar_preference(locale?)`, `time_data(locale?)`,
  `week_data(locale?)`, `delimiters(locale?)`.
- **Time zones** — `time_zone_name(zone, locale?, width?, kind?)`,
  `time_zone_exemplar_city(zone, locale?)`, `metazone_name(metazone, locale?,
  width?, kind?)`, `time_zone_formats(locale?)`, `time_zone_metazone(zone)`.
- **Units** — `unit_name(unit, locale?, form?)`, `unit_pattern(unit, count,
  locale?, form?)`, `unit_compound_pattern(compound, count, locale?, form?)`,
  `unit_sequence(items, locale?, form?)`, `duration_pattern(kind, locale?)`,
  `coordinate_unit_name(locale?, form?)`, `coordinate_unit_pattern(direction,
  locale?, form?)`, `unit_preferences(locale?)`, `unit_preference(category,
  locale?, usage?)`, `unit_gender(unit, locale?, form?)`,
  `unit_grammatical_pattern(unit, count, grammaticalCase, locale?, form?)`.
- **Currency** — `currency_name(code, locale?)`, `currency_symbol(code,
  locale?, form?)`, `currency_pattern(code, count, locale?)`,
  `currency_fraction(code)`.
- **Collation** — `collation_compare(a, b, locale?, options?)` (`-1` / `0` /
  `1`), `collation_sort_key(input, locale?, options?)` (`Uint8Array`),
  `collation_search(haystack, needle, locale?, options?)`, `collation_parent(
  locale?)`. `options` is the runtime collation options object
  `{ strength, caseFirst, caseLevel, numeric, ignorePunctuation }` (or the
  core's snake_case JSON text). On the wasm leg the comparator reads
  `collation/root.json` and the tailored JSON (`collation/<locale>.json`).
- **Locale** — `canonical_locale(locale?)`, `parent_locale(locale?)`,
  `maximize_locale(locale?)`, `minimize_locale(locale?, favor?)`,
  `language_matching()`, `language_match_distance(desired, supported)`,
  `locale_layout(locale?)`, `measurement_data(locale?)`,
  `locale_keywords(locale?)`.
- **RBNF** — `rbnf(locale)`, `rbnf_rulesets(locale)`, `spellout(number,
  locale?, ruleset?)`, `ordinal(number, locale?, ruleset?)`,
  `spellout_decimal(number, locale?, ruleset?)`, `ordinal_decimal(number,
  locale?, ruleset?)`.
- **Supplemental** — `territory_containment(code)`, `territory_contains(code)`,
  `territory_containers(code)`, `windows_zone(windowsId, territory?)`,
  `windows_zones()`, `windows_zone_name(ianaId)`, `subdivision_contains(code)`,
  `subdivision_container(code)`, `subdivision_containment()`,
  `character_fallback(code)`, `character_fallbacks()`, `grammatical_data()`,
  `grammatical_features(locale?)`, `grammatical_derivations(locale?)`,
  `person_list_gender(locale?)`, `emoji_annotation(emoji, locale?)`,
  `emoji_annotations(locale?)`, `emoji_derived_annotation(emoji, locale?)`,
  `emoji_derived_annotations(locale?)`, `bcp47_keywords()`,
  `bcp47_keyword(key)`, `subdivision_alias(code)`, `zone_alias(zoneId)`,
  `person_names(locale?)`, `person_name_order(locale?)`,
  `person_name_pattern(locale?, order?, length?, usage?, formality?)`,
  `segmentations(locale?)`, `sentence_suppressions(locale?)`,
  `context_transforms(locale?)`, `context_transform(locale, usage, context)`,
  `character_labels(locale?)`, `character_label(locale, key)`,
  `character_label_pattern(locale, key)`, `typographic_names(locale?)`,
  `typographic_name(locale, code)`, `exemplar_characters(locale?)`,
  `rg_scope()`.
- **Package** — `release()`, `locales()`, `verify()` (every artifact the
  manifest lists must be registered and sealed).

### Segmentation, transforms and unit conversion

The core's newer surfaces (rhoella/rhoella#442, #445) are exported over the
same text seam and convention (`CldrError: …` / `<Kind>Error: …` strings for
errors, plain JS objects and arrays for structured results, `null` for a
miss). Boundary offsets are Unicode code-point offsets into the text (an
astral character counts as one) — the same convention as `collation_search`.

- **Segmentation** (reads `segmentation-rules.json` and
  `unicode-properties.json`; when the attached package manifest lists
  `break-dfa.json` the core reads it too — the break-DFA fast path
  (rhoella/rhoella-cldr#179), falling back to the rule engine where its
  tables cannot answer) — `grapheme_boundaries(text, locale?)`,
  `word_boundaries(text, locale?)`, `sentence_boundaries(text, locale?)`
  return the UAX #29 boundary offsets (always including `0` and the text
  length; `[0]` for the empty text);
  `line_break_opportunities(text, locale?)` returns the UAX #14 break
  opportunities (no leading `0`, always ending with the text length; `[]`
  for the empty text; mandatory breaks included). `locale` selects a baked
  CLDR locale rule override through the subtag ladder (the ja word and line
  rules, the zh / zh-Hant line rules, …; no locale evaluates the root
  ruleset). `segment(text, kind, locale?)` returns the substrings between
  the kind's boundaries as a string array; `kind` is `"grapheme"`,
  `"word"`, `"sentence"` or `"line"` (with the reference's aliases); an
  unknown kind throws `CldrError: …`.
- **Transforms** (rule-based transforms read `transforms.json` and
  `unicode-properties.json`; the predefined operations — `NFC`, `NFD`,
  `NFKC`, `NFKD`, `Lower`, `Upper`, `Title`, `Null`, `Remove` — need no
  data) — `transforms()` returns the catalogue (380 objects sorted by id:
  `{ id, aliases, backward_aliases, source, target, direction, visibility,
  variant, draft, supported }`), `transform_lookup(id)` resolves a CLDR
  id, alias or predefined operation to `{ transform, direction, supported }`
  or `null`, and `transliterate(text, id)` applies it. An unknown id throws
  `UnknownTransformError: …`; a known transform outside the engine's scope
  `UnsupportedTransformError: …`.
- **Unit conversion** (reads `unit-conversion.json`;
  `convert_unit_to_preferred` also `unit-preferences.json`) —
  `convert_unit(value, from, to)` returns the converted decimal string;
  `convert_unit_to_parts(value, from, to)` decomposes into a chain (`to` a
  unit id or an array of unit ids; an element carrying `-and-` splits into
  its chain) and returns `[{ unit, value }]`;
  `convert_unit_to_preferred(value, from, locale?, usage?)` (locale
  defaults to `"en-US"`) returns `{ unit, parts: [{ unit, value }] }`;
  `unit_quantity(unit)` returns the unit's CLDR quantity (`"length"`,
  `"speed"`, …) or `null`. Errors: `UnknownUnitError: …`,
  `IncompatibleUnitsError: …`, `UnitConversionError: …` and
  `ArgumentError: …` (a non-numeric value or a malformed `to` argument).

### Case mapping, catalog workflow and the supplementary register

The adjacent-use-case surfaces (rhoella/rhoella#495: #496, #497, #498) are
exported over the same text seam and convention (`<Kind>Error: …` strings
for errors, plain JS objects and arrays for structured results, `null` for
a miss). `qa_catalog` returns the findings array and `diff_catalog` the
changes array — the TypeScript lane's shapes (the core's report object
carries them beside the summary).

- **Case mapping** (reads `casing.json` and `unicode-properties.json`; no
  data needs the files unless the text is non-empty) — `case_map(text,
  locale?, kind)` with `kind` `"upper"`, `"lower"`, `"title"` or `"fold"`:
  the Unicode 18.0.0 full mappings (SpecialCasing unconditional and
  conditional entries, the `tr`/`az`/`lt` language entries, Turkic
  folding). `locale` is nullable (`null`/absent is the root mappings).
  An unknown kind throws `ArgumentError: …`; without the artifacts a
  non-empty text is a `CldrError: …`.
- **Catalog workflow** — `qa_catalog(source, target, source_locale?,
  target_locale?)` returns the findings `[{ code, entry, attribute,
  detail, side }]` (parse errors, missing/extra messages, attributes,
  variables and terms, missing plural arms, identical-to-source); a
  target locale enables the plural-arm check against the sealed
  `plural-rules.json` (its absence is a `CldrError: …`). `diff_catalog(
  old, new)` returns the changes `[{ code, entry, attribute, detail }]`.
  `pseudo_localize(text)` applies the fixed 52-letter accent map.
- **Supplementary register** (reads the six CLDR 49.1 supplemental
  artifacts) — `script_metadata(script)` (`script-metadata.json`),
  `territory_info(territory)` (`territory-info.json`), `primary_zone(
  territory)` (`primary-zones.json`), `calendar_data(calendar)`
  (`calendar-data.json`), `code_mappings(code)` (`code-mappings.json`),
  `language_group(group)` / `language_groups(language)`
  (`language-groups.json`) — the baked record/list, or `null` for an
  unknown code.

The punctuation profiles are not exported from wasm (their 124 KB of
embedded profile JSON is not worth the binary size); they stay on the
native and pure-TS lanes.

## License

BSD-2-Clause.

Source: [rhoella/rhoella-ts](https://github.com/rhoella/rhoella-ts) (`crates/wasm`).
