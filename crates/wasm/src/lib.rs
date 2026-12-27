//! rhoella-wasm (rhoella/rhoella#266): the rhoella Fluent engine compiled
//! to WebAssembly with wasm-bindgen — the production Rust core for
//! browsers and edge runtimes. The Fluent surface rides the same
//! `Bundle` as the native bindings: parse FTL resources, format messages
//! and attributes with string variables, read the construction-error
//! records. MessageFormat 2 — the full specification (rhoella/rhoella#405)
//! — rides `mf2_format` / `mf2_format_with` / `mf2_format_parts`; the
//! sealed CLDR data package is supplied from host strings through
//! `set_cldr_manifest` / `add_cldr_artifact`.

use std::collections::HashMap;

use rhoella::{Bundle, Mf2BidiIsolation, Mf2Issue, Mf2Value};
use serde::Serialize;
use wasm_bindgen::prelude::*;

fn js_error(error: rhoella::FluentError) -> JsValue {
    JsValue::from_str(&error.to_string())
}

fn vars_from(value: Option<JsValue>) -> Result<HashMap<String, String>, JsValue> {
    let Some(value) = value else {
        return Ok(HashMap::new());
    };
    if value.is_null() || value.is_undefined() {
        return Ok(HashMap::new());
    }
    serde_wasm_bindgen::from_value::<HashMap<String, String>>(value)
        .map_err(|error| JsValue::from_str(&format!("vars must be a string map: {error}")))
}

/// A Fluent bundle in WebAssembly: add FTL resources, then format
/// messages or attributes with string variables.
#[wasm_bindgen]
pub struct WasmBundle {
    inner: Bundle,
    /// The catalog inventory: every accepted entry's id (terms keep their
    /// leading '-') with its sorted attribute names, in first-seen order —
    /// the same listing the pure engine's `Bundle.messages` exposes.
    inventory: Vec<(String, Vec<String>)>,
}

#[wasm_bindgen]
impl WasmBundle {
    /// A new bundle for a locale (default "en-US"); the locale feeds the
    /// plural-category selector arm.
    #[wasm_bindgen(constructor)]
    pub fn new(locale: Option<String>) -> WasmBundle {
        let mut inner = Bundle::new();
        if let Some(locale) = locale {
            inner.set_locale(locale);
        }
        WasmBundle { inner, inventory: Vec::new() }
    }

    /// Parse and add an FTL resource. Parser junk and duplicate ids are
    /// recorded on the bundle's error list (the core semantics); an
    /// invalid argument is a JS error.
    pub fn add_resource(&mut self, source: &str) -> Result<(), JsValue> {
        self.inner.add_resource(source).map_err(js_error)?;
        // The bundle has no public "list the ids" API (has_message is
        // false for terms); the parser's materialized messages are the
        // accepted entries, first resource first — a duplicate id keeps
        // the first definition, as the bundle's override error reports.
        if let Ok(messages) = rhoella::parse(source) {
            for message in messages {
                if self.inventory.iter().any(|(id, _)| id == &message.id) {
                    continue;
                }
                let mut attributes: Vec<String> = message.attributes.keys().cloned().collect();
                attributes.sort();
                self.inventory.push((message.id, attributes));
            }
        }
        Ok(())
    }

    /// The message and term ids the bundle defines, in first-seen order
    /// (term ids carry their leading '-').
    pub fn message_ids(&self) -> js_sys::Array {
        let array = js_sys::Array::new();
        for (id, _) in &self.inventory {
            array.push(&JsValue::from_str(id));
        }
        array
    }

    /// The attribute names a message defines, sorted; an empty array for
    /// an unknown id.
    pub fn message_attributes(&self, id: &str) -> js_sys::Array {
        let array = js_sys::Array::new();
        if let Some((_, attributes)) = self.inventory.iter().find(|(mid, _)| mid == id) {
            for attribute in attributes {
                array.push(&JsValue::from_str(attribute));
            }
        }
        array
    }

    /// Format a message (optionally one of its attributes) with a string
    /// variable map (`{ name: "value" }`). Returns the rendered string —
    /// `null` for a no-value message.
    pub fn format(
        &self,
        id: &str,
        attribute: Option<String>,
        vars: Option<JsValue>,
    ) -> Result<Option<String>, JsValue> {
        let vars = vars_from(vars)?;
        self.inner
            .format(id, &vars, attribute.as_deref())
            .map_err(js_error)
    }

    /// Whether the bundle defines a message.
    pub fn has_message(&self, id: &str) -> bool {
        self.inner.has_message(id)
    }

    /// The bundle's parse / override error records: `[{ type, desc }]`.
    pub fn errors(&self) -> js_sys::Array {
        let array = js_sys::Array::new();
        for error in self.inner.errors().iter() {
            let record = js_sys::Object::new();
            let _ = js_sys::Reflect::set(
                &record,
                &JsValue::from_str("type"),
                &JsValue::from_str(&error.error_type),
            );
            let _ = js_sys::Reflect::set(
                &record,
                &JsValue::from_str("desc"),
                &JsValue::from_str(&error.desc),
            );
            array.push(&record);
        }
        array
    }
}

fn set_property(target: &js_sys::Object, key: &str, value: &JsValue) {
    let _ = js_sys::Reflect::set(target, &JsValue::from_str(key), value);
}

fn mf2_params_from(value: Option<JsValue>) -> Result<HashMap<String, Mf2Value>, JsValue> {
    let mut params = HashMap::new();
    let Some(value) = value else {
        return Ok(params);
    };
    if value.is_null() || value.is_undefined() {
        return Ok(params);
    }
    if !value.is_object() {
        return Err(JsValue::from_str("params must be an object"));
    }
    let entries = js_sys::Object::entries(&js_sys::Object::from(value));
    for entry in entries.iter() {
        let entry: js_sys::Array = entry.into();
        let key = entry
            .get(0)
            .as_string()
            .ok_or_else(|| JsValue::from_str("params keys must be strings"))?;
        let raw = entry.get(1);
        let converted = if let Some(text) = raw.as_string() {
            Mf2Value::Text(text)
        } else if let Some(number) = raw.as_f64() {
            Mf2Value::Number(number)
        } else if let Some(flag) = raw.as_bool() {
            Mf2Value::Bool(flag)
        } else {
            return Err(JsValue::from_str(&format!(
                "params.{key} must be a string, number or boolean"
            )));
        };
        params.insert(key, converted);
    }
    Ok(params)
}

fn isolation_of(value: Option<&str>) -> Mf2BidiIsolation {
    match value {
        Some("none") => Mf2BidiIsolation::None,
        _ => Mf2BidiIsolation::Default,
    }
}

fn issues_to_js(errors: &[Mf2Issue]) -> js_sys::Array {
    let array = js_sys::Array::new();
    for issue in errors {
        let record = js_sys::Object::new();
        set_property(&record, "type", &JsValue::from_str(&issue.kind));
        set_property(&record, "message", &JsValue::from_str(&issue.message));
        array.push(&record);
    }
    array
}

/// Format a MessageFormat 2 message under the Default Bidi Strategy: the
/// formatted string. The params map takes strings, numbers and booleans
/// (omitted or null for none). A malformed message is a JS error (the
/// syntax error message); an invalid one the data-model error.
#[wasm_bindgen]
pub fn mf2_format(
    source: &str,
    params: Option<JsValue>,
    locale: Option<String>,
) -> Result<String, JsValue> {
    let params = mf2_params_from(params)?;
    rhoella::mf2_format(source, &params, locale.as_deref().unwrap_or("en-US")).map_err(js_error)
}

/// Format a MessageFormat 2 message with its recoverable errors:
/// `{ text, errors }` where `errors` is `[{ type, message }]` in the
/// order they were emitted. `bidi_isolation` is "default" (the Default
/// Bidi Strategy) or "none".
#[wasm_bindgen]
pub fn mf2_format_with(
    source: &str,
    params: Option<JsValue>,
    locale: Option<String>,
    bidi_isolation: Option<String>,
) -> Result<JsValue, JsValue> {
    let params = mf2_params_from(params)?;
    let formatted = rhoella::mf2_format_with(
        source,
        &params,
        locale.as_deref().unwrap_or("en-US"),
        isolation_of(bidi_isolation.as_deref()),
    )
    .map_err(js_error)?;
    let result = js_sys::Object::new();
    set_property(&result, "text", &JsValue::from_str(&formatted.text));
    set_property(&result, "errors", &issues_to_js(&formatted.errors));
    Ok(result.into())
}

/// Format a MessageFormat 2 message into its structured parts:
/// `{ parts, errors }` — the specification's part objects (text, markup,
/// bidiIsolation and one value part per expression) and the errors as in
/// `mf2_format_with`.
#[wasm_bindgen]
pub fn mf2_format_parts(
    source: &str,
    params: Option<JsValue>,
    locale: Option<String>,
    bidi_isolation: Option<String>,
) -> Result<JsValue, JsValue> {
    let params = mf2_params_from(params)?;
    let formatted = rhoella::mf2_format_parts(
        source,
        &params,
        locale.as_deref().unwrap_or("en-US"),
        isolation_of(bidi_isolation.as_deref()),
    )
    .map_err(js_error)?;
    let serializer = serde_wasm_bindgen::Serializer::new().serialize_maps_as_objects(true);
    let parts = formatted
        .parts
        .serialize(&serializer)
        .map_err(|error| JsValue::from_str(&format!("cannot convert parts: {error}")))?;
    let result = js_sys::Object::new();
    set_property(&result, "parts", &parts);
    set_property(&result, "errors", &issues_to_js(&formatted.errors));
    Ok(result.into())
}

/// Supply the sealed CLDR data package from host strings — there is no
/// filesystem in the browser: pass the package's `manifest.json` text
/// first, then each artifact's JSON text by its manifest path with
/// `add_cldr_artifact`. Reads stay checksum-verified against the manifest
/// seal (a mismatch is a JS error). With the package attached, the
/// locale surfaces work in wasm: Fluent's numeric plural select and
/// MF2's `:number` / `:spellout` / `:ordinal`.
#[wasm_bindgen]
pub fn set_cldr_manifest(manifest: &str) -> Result<(), JsValue> {
    rhoella::cldr_data::load_cldr_data_text(manifest).map_err(js_error)
}

/// Register one CLDR artifact's JSON text for the in-memory package
/// (see `set_cldr_manifest`), keyed by its manifest path — for example
/// `plural-rules.json`, `number-symbols.json`, `units/en.json`.
#[wasm_bindgen]
pub fn add_cldr_artifact(path: &str, text: &str) {
    rhoella::cldr_data::set_artifact_text(path, text)
}
