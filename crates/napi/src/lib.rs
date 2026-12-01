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

/// Point the core's profile loader at a profile directory.
#[napi]
pub fn set_profiles_data_dir(path: String) -> () {
  rhoella::set_profiles_data_dir(std::path::Path::new(&path));
}
