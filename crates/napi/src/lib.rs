//! The rhoella Rust core, bound for node (napi-rs) — rhoella#31/#32.
//! One engine implementation; byte-identity by construction.

use napi_derive::napi;

/// Render a number under a profile: the number profile interpreter
/// (docs/number-profiles/SPEC.md) in the Rust core.
#[napi]
pub fn render_number(
  value: String,
  profile: Option<String>,
  format: Option<String>,
  lang: Option<String>,
) -> napi::Result<String> {
  rhoella::render_number(
    &value,
    &profile.unwrap_or_else(|| "base".to_string()),
    format.as_deref(),
    &lang.unwrap_or_else(|| "en".to_string()),
  )
  .map_err(|e| napi::Error::from_reason(format!("{}: {}", e.kind(), e)))
}

/// Render a number under a profile with an INLINE format delta (YAML
/// text, a mapping) merged over the resolved chain (plurimath#652).
#[napi]
pub fn render_number_delta(
  value: String,
  profile: String,
  format: Option<String>,
  lang: Option<String>,
  delta_yaml: String,
) -> napi::Result<String> {
  rhoella::render_number_delta(
    &value,
    &profile,
    format.as_deref(),
    &lang.unwrap_or_else(|| "en".to_string()),
    &delta_yaml,
  )
  .map_err(|e| napi::Error::from_reason(format!("{}: {}", e.kind(), e)))
}

/// Point the core's profile loader at a profile directory.
#[napi]
pub fn set_profiles_data_dir(path: String) -> () {
  rhoella::set_profiles_data_dir(std::path::Path::new(&path));
}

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
    .map_err(|e| napi::Error::from_reason(format!("{}: {}", e.kind(), e)))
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
    .map_err(|e| napi::Error::from_reason(format!("{}: {}", e.kind(), e)))
}

/// Point the core's CLDR loader at a sealed package directory.
#[napi]
pub fn set_cldr_data_dir(path: String) -> () {
  rhoella::cldr_data::set_data_dir(Some(std::path::PathBuf::from(path)));
}
