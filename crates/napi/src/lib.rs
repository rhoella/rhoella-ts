//! The rhoella Rust core, bound for node (napi-rs) — rhoella#31/#32.
//! One engine implementation; byte-identity by construction.

use napi_derive::napi;

/// The UCA sort key bytes for one string under the locale's collation
/// (root when `locale` is None) — the sealed tailoring resolved through
/// the subtag ladder (rhoella#38).
#[napi]
pub fn collation_sort_key(
  input: String,
  locale: Option<String>,
) -> napi::Result<napi::bindgen_prelude::Buffer> {
  rhoella::cldr_data::collation_sort_key(&input, locale.as_deref())
    .map(napi::bindgen_prelude::Buffer::from)
    .map_err(|e| napi::Error::from_reason(format!("{}", e)))
}

/// Byte-level collation of two strings: -1 / 0 / 1 under the locale's
/// collation (root when `locale` is None).
#[napi]
pub fn collation_compare(a: String, b: String, locale: Option<String>) -> napi::Result<i8> {
  use std::cmp::Ordering;
  rhoella::cldr_data::collation_compare(&a, &b, locale.as_deref())
    .map(|order| match order {
      Ordering::Less => -1,
      Ordering::Equal => 0,
      Ordering::Greater => 1,
    })
    .map_err(|e| napi::Error::from_reason(format!("{}", e)))
}

fn collation_options(options: Option<String>) -> napi::Result<rhoella::CollationOptions> {
  match options {
    None => Ok(rhoella::CollationOptions::default()),
    Some(json) => rhoella::CollationOptions::from_json_str(&json)
      .map_err(napi::Error::from_reason),
  }
}

/// The UCA sort key bytes under the runtime collation options
/// (rhoella/rhoella#270): `options` is the JSON options object
/// ({strength, case_first, case_level, numeric, ignore_punctuation}).
#[napi]
pub fn collation_sort_key_with(
  input: String,
  locale: Option<String>,
  options: Option<String>,
) -> napi::Result<napi::bindgen_prelude::Buffer> {
  let opts = collation_options(options)?;
  rhoella::cldr_data::collation_sort_key_with(&input, locale.as_deref(), &opts)
    .map(napi::bindgen_prelude::Buffer::from)
    .map_err(|e| napi::Error::from_reason(format!("{}", e)))
}

/// Byte-level collation under the runtime collation options.
#[napi]
pub fn collation_compare_with(
  a: String,
  b: String,
  locale: Option<String>,
  options: Option<String>,
) -> napi::Result<i8> {
  use std::cmp::Ordering;
  let opts = collation_options(options)?;
  rhoella::cldr_data::collation_compare_with(&a, &b, locale.as_deref(), &opts)
    .map(|order| match order {
      Ordering::Less => -1,
      Ordering::Equal => 0,
      Ordering::Greater => 1,
    })
    .map_err(|e| napi::Error::from_reason(format!("{}", e)))
}

/// Collation-based substring search: [start, end] code-point offsets or null.
#[napi]
pub fn collation_search(
  haystack: String,
  needle: String,
  locale: Option<String>,
  options: Option<String>,
) -> napi::Result<Option<Vec<u32>>> {
  let opts = collation_options(options)?;
  rhoella::cldr_data::collation_search(&haystack, &needle, locale.as_deref(), &opts)
    .map(|found| found.map(|(start, end)| vec![start as u32, end as u32]))
    .map_err(|e| napi::Error::from_reason(format!("{}", e)))
}

/// Point the core's CLDR loader at a sealed package directory.
#[napi]
pub fn set_cldr_data_dir(path: String) -> () {
  rhoella::cldr_data::set_data_dir(Some(std::path::PathBuf::from(path)));
}

fn cldr_error(error: rhoella::FluentError) -> napi::Error {
  napi::Error::from_reason(format!("{}", error))
}

fn json_option(value: Option<serde_json::Value>) -> Option<String> {
  value.map(|v| v.to_string())
}

#[napi]
pub fn cldr_release() -> napi::Result<String> {
  rhoella::cldr_data::release().map_err(cldr_error)
}

#[napi]
pub fn cldr_locales() -> napi::Result<String> {
  rhoella::cldr_data::locales()
    .map(|l| serde_json::Value::Array(l.into_iter().map(serde_json::Value::String).collect()).to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_unit_name(unit: String, locale: String, form: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::unit_name(&unit, &locale, &form).map_err(cldr_error)
}

#[napi]
pub fn cldr_unit_pattern(
  unit: String,
  count: String,
  locale: String,
  form: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::unit_pattern(&unit, &count, &locale, &form).map_err(cldr_error)
}

#[napi]
pub fn cldr_unit_compound_pattern(
  compound: String,
  count: Option<String>,
  locale: String,
  form: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::unit_compound_pattern(&compound, count.as_deref(), &locale, &form)
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_currency_name(code: String, locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::currency_name(&code, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_currency_symbol(
  code: String,
  locale: String,
  form: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::currency_symbol(&code, &locale, &form).map_err(cldr_error)
}

#[napi]
pub fn cldr_currency_pattern(
  code: String,
  count: String,
  locale: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::currency_pattern(&code, &count, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_date_pattern(locale: String, kind: String, format: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::date_pattern(&locale, &kind, &format).map_err(cldr_error)
}

#[napi]
pub fn cldr_date_field_name(field: String, locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::date_field_name(&field, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_relative_date(field: String, offset: f64, locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::relative_date(&field, offset as i32, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_relative_time_pattern(
  field: String,
  count: String,
  locale: String,
  direction: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::relative_time_pattern(&field, &count, &locale, &direction).map_err(cldr_error)
}

#[napi]
pub fn cldr_date_skeleton(locale: String, skeleton: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::date_skeleton(&locale, &skeleton).map_err(cldr_error)
}

#[napi]
pub fn cldr_date_interval_patterns(
  locale: String,
  skeleton: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::date_interval_patterns(&locale, &skeleton)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_date_interval_pattern(
  locale: String,
  skeleton: String,
  greatest_difference: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::date_interval_pattern(&locale, &skeleton, &greatest_difference)
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_interval_format_fallback(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::interval_format_fallback(&locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_time_zone_name(
  zone: String,
  locale: String,
  width: String,
  kind: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::time_zone_name(&zone, &locale, &width, &kind).map_err(cldr_error)
}

#[napi]
pub fn cldr_time_zone_exemplar_city(
  zone: String,
  locale: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::time_zone_exemplar_city(&zone, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_metazone_name(
  metazone: String,
  locale: String,
  width: String,
  kind: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::metazone_name(&metazone, &locale, &width, &kind).map_err(cldr_error)
}

#[napi]
pub fn cldr_time_zone_formats(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::time_zone_formats(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_time_zone_metazone(zone: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::time_zone_metazone(&zone).map_err(cldr_error)
}

#[napi]
pub fn cldr_rbnf_rulesets(locale: String) -> napi::Result<String> {
  rhoella::cldr_data::rbnf_rulesets(&locale)
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_delimiters(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::delimiters(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_verify() -> napi::Result<bool> {
  rhoella::cldr_data::verify().map_err(cldr_error)
}

#[napi]
pub fn plural_rules(locale: String, plural_type: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::plural_rules(&locale, &plural_type)
    .map(|pairs| pairs.map(|pairs| {
      let mut map = serde_json::Map::new();
      for (key, value) in pairs {
        map.insert(key, serde_json::Value::String(value));
      }
      serde_json::Value::Object(map).to_string()
    }))
    .map_err(cldr_error)
}

#[napi]
pub fn plural_category(number: String, locale: String, plural_type: String) -> napi::Result<String> {
  rhoella::plural_category(&number, &locale, &plural_type).map_err(cldr_error)
}

#[napi]
pub fn cldr_plural_range(start: String, end: String, locale: String) -> napi::Result<String> {
  rhoella::cldr_data::plural_range(&start, &end, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_week_data(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::week_data(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_measurement_data(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::measurement_data(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_locale_display_pattern(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::locale_display_pattern(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_subdivision_names(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::subdivision_names(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_subdivision_name(code: String, locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::subdivision_name(&code, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_number_patterns(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::number_patterns(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_locale_layout(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::locale_layout(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_context_transforms(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::context_transforms(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_context_transform(
  locale: String,
  usage: String,
  context: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::context_transform(&locale, &usage, &context).map_err(cldr_error)
}

#[napi]
pub fn cldr_character_labels(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::character_labels(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_character_label(locale: String, key: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::character_label(&locale, &key).map_err(cldr_error)
}

#[napi]
pub fn cldr_character_label_pattern(locale: String, key: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::character_label_pattern(&locale, &key).map_err(cldr_error)
}

#[napi]
pub fn cldr_typographic_names(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::typographic_names(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_typographic_name(locale: String, code: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::typographic_name(&locale, &code).map_err(cldr_error)
}

#[napi]
pub fn cldr_exemplar_characters(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::exemplar_characters(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_compact_decimal_formats(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::compact_decimal_formats(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_compact_decimal_pattern(
  locale: String,
  magnitude: String,
  count: String,
  style: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::compact_decimal_pattern(&locale, &magnitude, &count, &style)
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_currency_spacing(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::currency_spacing(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_number_symbols_for(
  locale: String,
  numbering_system: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::number_symbols_for(&locale, &numbering_system)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_rg_scope() -> napi::Result<String> {
  rhoella::cldr_data::rg_scope()
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_canonical_locale(locale: String) -> napi::Result<String> {
  rhoella::cldr_data::canonical_locale(&locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_numbering_system(code: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::numbering_system(&code)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_numbering_systems() -> napi::Result<String> {
  rhoella::cldr_data::numbering_systems()
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_default_numbering_system(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::default_numbering_system(&locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_other_numbering_systems(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::other_numbering_systems(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_territory_containment(code: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::territory_containment(&code)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_territory_contains(code: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::territory_contains(&code)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_territory_containers(code: String) -> napi::Result<String> {
  rhoella::cldr_data::territory_containers(&code)
    .map(|items| {
      serde_json::Value::Array(items.into_iter().map(serde_json::Value::String).collect())
        .to_string()
    })
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_windows_zone(windows_id: String, territory: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::windows_zone(&windows_id, &territory)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_windows_zones() -> napi::Result<String> {
  rhoella::cldr_data::windows_zones()
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_windows_zone_name(iana_id: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::windows_zone_name(&iana_id).map_err(cldr_error)
}

#[napi]
pub fn cldr_subdivision_contains(code: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::subdivision_contains(&code)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_subdivision_container(code: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::subdivision_container(&code).map_err(cldr_error)
}

#[napi]
pub fn cldr_subdivision_containment() -> napi::Result<String> {
  rhoella::cldr_data::subdivision_containment()
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_character_fallback(code: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::character_fallback(&code)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_character_fallbacks() -> napi::Result<String> {
  rhoella::cldr_data::character_fallbacks()
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_language_matching() -> napi::Result<String> {
  rhoella::cldr_data::language_matching()
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_language_match_distance(desired: String, supported: String) -> napi::Result<i64> {
  rhoella::cldr_data::language_match_distance(&desired, &supported).map_err(cldr_error)
}

#[napi]
pub fn cldr_grammatical_data() -> napi::Result<String> {
  rhoella::cldr_data::grammatical_data()
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_grammatical_features(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::grammatical_features(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_grammatical_derivations(locale: String) -> napi::Result<String> {
  rhoella::cldr_data::grammatical_derivations(&locale)
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_person_list_gender(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::person_list_gender(&locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_emoji_annotation(emoji: String, locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::emoji_annotation(&emoji, &locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_emoji_annotations(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::emoji_annotations(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_bcp47_keywords() -> napi::Result<String> {
  rhoella::cldr_data::bcp47_keywords()
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_bcp47_keyword(key: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::bcp47_keyword(&key)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_subdivision_alias(code: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::subdivision_alias(&code)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_zone_alias(zone_id: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::zone_alias(&zone_id)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_person_names(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::person_names(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_person_name_order(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::person_name_order(&locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_person_name_pattern(
  locale: String,
  order: Option<String>,
  length: Option<String>,
  usage: Option<String>,
  formality: Option<String>,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::person_name_pattern(
    &locale,
    order.as_deref(),
    length.as_deref(),
    usage.as_deref(),
    formality.as_deref(),
  )
  .map_err(cldr_error)
}

#[napi]
pub fn cldr_locale_keywords(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::locale_keywords(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_segmentations(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::segmentations(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_sentence_suppressions(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::sentence_suppressions(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_unit_gender(unit: String, locale: String, form: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::unit_gender(&unit, &locale, &form).map_err(cldr_error)
}

#[napi]
pub fn cldr_unit_grammatical_pattern(
  unit: String,
  count: String,
  locale: String,
  form: String,
  grammatical_case: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::unit_grammatical_pattern(&unit, &count, &locale, &form, &grammatical_case)
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_emoji_derived_annotation(emoji: String, locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::emoji_derived_annotation(&emoji, &locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_emoji_derived_annotations(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::emoji_derived_annotations(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_currency_fraction(code: String) -> napi::Result<String> {
  rhoella::cldr_data::currency_fraction(&code)
    .map(|value| value.to_string())
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_calendar_preference(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::calendar_preference(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_time_data(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::time_data(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_day_period_rules(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::day_period_rules(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_day_period(time: String, locale: String, rule_type: String) -> napi::Result<String> {
  rhoella::cldr_data::day_period(&time, &locale, &rule_type).map_err(cldr_error)
}

#[napi]
pub fn cldr_unit_preferences(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::unit_preferences(&locale)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_unit_preference(
  category: String,
  locale: String,
  usage: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::unit_preference(&category, &locale, &usage)
    .map(|value| value.map(|v| v.to_string()))
    .map_err(cldr_error)
}

#[napi]
pub fn cldr_parent_locale(locale: String) -> napi::Result<String> {
  rhoella::cldr_data::parent_locale(&locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_collation_parent(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::collation_parent(&locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_maximize_locale(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::maximize_locale(&locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_minimize_locale(locale: String, favor: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::minimize_locale(&locale, &favor).map_err(cldr_error)
}

#[napi]
pub fn calendar_symbols(
  locale: String,
  calendar: Option<String>,
) -> napi::Result<Option<String>> {
  let calendar = calendar.unwrap_or_else(|| "gregorian".to_string());
  rhoella::cldr_data::calendar_symbols_in(&locale, &calendar)
    .map(json_option)
    .map_err(cldr_error)
}

#[napi]
pub fn list_patterns() -> napi::Result<String> {
  rhoella::cldr_data::list_patterns().map(|v| v.to_string()).map_err(cldr_error)
}

#[napi]
pub fn list(items: String, locale: String, conj: String, style: String) -> napi::Result<String> {
  let items: Vec<String> = serde_json::from_str(&items)
    .map_err(|e| napi::Error::from_reason(format!("ParseError: {e}")))?;
  let refs: Vec<&str> = items.iter().map(String::as_str).collect();
  rhoella::cldr_data::list(&refs, &locale, &conj, &style).map_err(cldr_error)
}

#[napi]
pub fn number_symbols(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::number_symbols(&locale).map(json_option).map_err(cldr_error)
}

#[napi]
pub fn number_format(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::number_format(&locale).map(json_option).map_err(cldr_error)
}

#[napi]
pub fn rbnf(locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::rbnf(&locale).map(json_option).map_err(cldr_error)
}

#[napi]
pub fn display_name(code: String, locale: String, kind: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::display_name(&code, &locale, &kind).map_err(cldr_error)
}

#[napi]
pub fn cldr_code_pattern(kind: String, locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::code_pattern(&kind, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_unit_sequence(items: String, locale: String, form: String) -> napi::Result<String> {
  let items: Vec<String> = serde_json::from_str(&items)
    .map_err(|e| napi::Error::from_reason(format!("ParseError: {e}")))?;
  let refs: Vec<&str> = items.iter().map(String::as_str).collect();
  rhoella::cldr_data::unit_sequence(&refs, &locale, &form).map_err(cldr_error)
}

#[napi]
pub fn cldr_duration_pattern(kind: String, locale: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::duration_pattern(&kind, &locale).map_err(cldr_error)
}

#[napi]
pub fn cldr_coordinate_unit_name(locale: String, form: String) -> napi::Result<Option<String>> {
  rhoella::cldr_data::coordinate_unit_name(&locale, &form).map_err(cldr_error)
}

#[napi]
pub fn cldr_coordinate_unit_pattern(
  direction: String,
  locale: String,
  form: String,
) -> napi::Result<Option<String>> {
  rhoella::cldr_data::coordinate_unit_pattern(&direction, &locale, &form).map_err(cldr_error)
}

#[napi]
pub fn spellout(number: i64, locale: String, ruleset: String) -> napi::Result<String> {
  rhoella::spellout(number as i128, &locale, &ruleset).map_err(cldr_error)
}

#[napi]
pub fn spellout_decimal(number: String, locale: String, ruleset: String) -> napi::Result<String> {
  rhoella::spellout_decimal(&number, &locale, &ruleset).map_err(cldr_error)
}

#[napi]
pub fn ordinal(number: i64, locale: String, ruleset: String) -> napi::Result<String> {
  rhoella::ordinal(number as i128, &locale, &ruleset).map_err(cldr_error)
}

#[napi]
pub fn ordinal_decimal(number: String, locale: String, ruleset: String) -> napi::Result<String> {
  rhoella::ordinal_decimal(&number, &locale, &ruleset).map_err(cldr_error)
}

// ---- adjacent use cases (rhoella/rhoella-ts#136, rhoella/rhoella#495;
// core 0.3.83) ---------------------------------------------------------

/// Unicode 18.0.0 full case mapping (`upper` / `lower` / `title` /
/// `fold`): the language subtag of `locale` selects the Turkic and
/// Lithuanian SpecialCasing entries; `null` is the root mappings.
#[napi]
pub fn case_map(text: String, locale: Option<String>, kind: String) -> napi::Result<String> {
  rhoella::case_map(&text, locale.as_deref().unwrap_or(""), &kind).map_err(cldr_error)
}

/// Compare a translation catalog with its source: the report JSON
/// `{source, target, findings, summary}` in the reference's
/// deterministic order (the host wrapper returns the findings array).
#[napi]
pub fn qa_catalog(
  source: String,
  target: String,
  source_locale: Option<String>,
  target_locale: Option<String>,
) -> napi::Result<String> {
  rhoella::qa_catalog(
    &source,
    &target,
    source_locale.as_deref().unwrap_or(""),
    target_locale.as_deref().unwrap_or(""),
  )
  .map(|report| report.to_string())
  .map_err(cldr_error)
}

/// The deterministic change list between two catalog versions: the
/// report JSON `{old, new, changes, summary}` (the host wrapper returns
/// the changes array).
#[napi]
pub fn diff_catalog(old: String, new: String) -> napi::Result<String> {
  rhoella::diff_catalog(&old, &new)
    .map(|report| report.to_string())
    .map_err(cldr_error)
}

/// The fixed 52-letter accent map of the pseudo-localization surface.
#[napi]
pub fn pseudo_localize(text: String) -> String {
  rhoella::pseudo_localize(&text)
}

/// The CLDR script metadata record for a script code (`Latn`), or
/// `null` for an unknown code (script-metadata.json).
#[napi]
pub fn cldr_script_metadata(script: String) -> napi::Result<Option<String>> {
  rhoella::script_metadata(&script)
    .map(json_option)
    .map_err(cldr_error)
}

/// The CLDR territory info record for a territory code (`DE`), or
/// `null` (territory-info.json).
#[napi]
pub fn cldr_territory_info(territory: String) -> napi::Result<Option<String>> {
  rhoella::territory_info(&territory)
    .map(json_option)
    .map_err(cldr_error)
}

/// The primary IANA time zone of a territory (`DE`), or `null`
/// (primary-zones.json).
#[napi]
pub fn cldr_primary_zone(territory: String) -> napi::Result<Option<String>> {
  rhoella::primary_zone(&territory)
    .map(json_option)
    .map_err(cldr_error)
}

/// The CLDR calendar data record for a calendar id (`gregorian`), or
/// `null` (calendar-data.json).
#[napi]
pub fn cldr_calendar_data(calendar: String) -> napi::Result<Option<String>> {
  rhoella::calendar_data(&calendar)
    .map(json_option)
    .map_err(cldr_error)
}

/// The CLDR code mappings record for a territory or currency code, or
/// `null` (code-mappings.json).
#[napi]
pub fn cldr_code_mappings(code: String) -> napi::Result<Option<String>> {
  rhoella::code_mappings(&code)
    .map(json_option)
    .map_err(cldr_error)
}

/// The member codes of a CLDR language group (`gem`), or `null`
/// (language-groups.json).
#[napi]
pub fn cldr_language_group(group: String) -> napi::Result<Option<String>> {
  rhoella::language_group(&group)
    .map(json_option)
    .map_err(cldr_error)
}

/// The CLDR language groups a language code belongs to (`en`), or
/// `null` (language-groups.json by_language).
#[napi]
pub fn cldr_language_groups(language: String) -> napi::Result<Option<String>> {
  rhoella::language_groups(&language)
    .map(json_option)
    .map_err(cldr_error)
}

fn parse_messages(messages_json: String) -> napi::Result<std::collections::HashMap<String, rhoella::Message>> {
  let raw: std::collections::HashMap<String, String> = serde_json::from_str(&messages_json)
    .map_err(|e| napi::Error::from_reason(format!("ParseError: {e}")))?;
  let mut resource = String::new();
  for (id, value) in &raw {
    resource.push_str(id);
    resource.push_str(" = ");
    let indented = value.lines().enumerate()
      .map(|(index, line)| if index == 0 { line.to_string() } else { format!("    {line}") })
      .collect::<Vec<_>>().join("\n");
    resource.push_str(&indented);
    resource.push('\n');
  }
  let parsed = rhoella::parse(&resource).map_err(cldr_error)?;
  Ok(parsed.into_iter().map(|message| (message.id.clone(), message)).collect())
}

/// Raw-pattern Fluent formatting with the host locale (rhoella 0.3.1).
#[napi]
pub fn format_with_locale(
  pattern: String,
  vars_json: String,
  messages_json: String,
  locale: String,
) -> napi::Result<String> {
  let vars: std::collections::HashMap<String, String> = serde_json::from_str(&vars_json)
    .map_err(|e| napi::Error::from_reason(format!("ParseError: {e}")))?;
  let messages = parse_messages(messages_json)?;
  rhoella::format_with_locale(&pattern, &vars, &messages, &locale).map_err(cldr_error)
}

/// Raw-pattern Fluent formatting with the host locale and isolation.
#[napi]
pub fn format_with_options(
  pattern: String,
  vars_json: String,
  messages_json: String,
  locale: String,
  use_isolating: bool,
) -> napi::Result<String> {
  let vars: std::collections::HashMap<String, String> = serde_json::from_str(&vars_json)
    .map_err(|e| napi::Error::from_reason(format!("ParseError: {e}")))?;
  let messages = parse_messages(messages_json)?;
  rhoella::format_with_options(&pattern, &vars, &messages, &locale, use_isolating)
    .map_err(cldr_error)
}

/// A stateful Fluent bundle over the Rust core (default function
/// registry). The host adds resources and formats by id.
#[napi]
pub struct NativeBundle {
  inner: std::cell::RefCell<rhoella::Bundle>,
}

#[napi]
impl NativeBundle {
  #[napi(constructor)]
  pub fn new() -> Self {
    Self {
      inner: std::cell::RefCell::new(rhoella::Bundle::new()),
    }
  }

  #[napi]
  pub fn add_resource(&self, source: String) -> napi::Result<()> {
    self
      .inner
      .borrow_mut()
      .add_resource(&source)
      .map(|_| ())
      .map_err(cldr_error)
  }

  #[napi]
  pub fn format(
    &self,
    id: String,
    vars_json: Option<String>,
    attribute: Option<String>,
  ) -> napi::Result<Option<String>> {
    let vars: std::collections::HashMap<String, String> = match vars_json {
      Some(json) => serde_json::from_str(&json)
        .map_err(|e| napi::Error::from_reason(format!("ParseError: {e}")))?,
      None => std::collections::HashMap::new(),
    };
    self
      .inner
      .borrow()
      .format(&id, &vars, attribute.as_deref())
      .map_err(cldr_error)
  }

  #[napi]
  pub fn set_locale(&self, locale: String) {
    self.inner.borrow_mut().set_locale(locale);
  }
}
