//! rhoella-wasm (rhoella/rhoella#266): the rhoella Fluent engine compiled
//! to WebAssembly with wasm-bindgen — the production Rust core for
//! browsers and edge runtimes. The Fluent surface rides the same
//! `Bundle` as the native bindings: parse FTL resources, format messages
//! and attributes with string variables, read the construction-error
//! records. MessageFormat 2 — the full specification (rhoella/rhoella#405)
//! — rides `mf2_format` / `mf2_format_with` / `mf2_format_parts`; the
//! sealed CLDR data package is supplied from host strings through
//! `set_cldr_manifest` / `add_cldr_artifact`, and the CLDR locale surface
//! (rhoella/rhoella-ts#109) rides the `rhoella::cldr_data` functions over
//! that package — `plural_category`, `list`, `display_name`,
//! `number_format`, `date_pattern`, `unit_name`, `currency_symbol`,
//! `collation_compare` … (the full export list is in the CLDR section at
//! the end of this file; the browser loader is `rhoella/wasm-cldr`).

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
        WasmBundle { inner }
    }

    /// Parse and add an FTL resource. Parser junk and duplicate ids are
    /// recorded on the bundle's error list (the core semantics); an
    /// invalid argument is a JS error.
    pub fn add_resource(&mut self, source: &str) -> Result<(), JsValue> {
        self.inner.add_resource(source).map_err(js_error)?;
        Ok(())
    }

    /// The message and term ids the bundle defines, in first-seen order
    /// (term ids carry their leading '-').
    pub fn message_ids(&self) -> js_sys::Array {
        let array = js_sys::Array::new();
        for id in self.inner.message_ids() {
            array.push(&JsValue::from_str(&id));
        }
        array
    }

    /// The attribute names a message defines, sorted; an empty array for
    /// an unknown id.
    pub fn message_attributes(&self, id: &str) -> js_sys::Array {
        let array = js_sys::Array::new();
        for attribute in self.inner.message_attributes(id) {
            array.push(&JsValue::from_str(&attribute));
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

// ---------------------------------------------------------------------------
// The CLDR locale surface (rhoella/rhoella-ts#109) over the attached
// package: the same `rhoella::cldr_data` functions the native bindings
// and the pure TypeScript reader carry, calling the JSON text seam the
// host supplies with `set_cldr_manifest` + `add_cldr_artifact` (the
// wasm build has no filesystem and never reads the baked binaries —
// `collation/root.bin`, `units/en.bin`, … stay unused, the JSON is the
// source). Every read is checksum-verified against the manifest seal by
// the core; a read of an artifact that was not registered is a
// CldrError, a tampered artifact a checksum mismatch — never silently
// wrong data.
//
// Errors are JS strings in the core's Display form ("CldrError: …",
// the same convention as `mf2_format`'s "ParseError: …"). Object results
// are plain JS objects (serde-wasm-bindgen with maps as objects), `None`
// results are `null` — the shapes the TypeScript lane returns.
// Optional arguments default to the TypeScript lane's defaults
// (locale "en-US", form "long", kind "language" / "date", …).
// ---------------------------------------------------------------------------

use rhoella::CollationOptions;
use std::cmp::Ordering;

fn text_or(value: Option<String>, fallback: &str) -> String {
    value.unwrap_or_else(|| fallback.to_string())
}

fn nullable_text(value: Option<String>) -> JsValue {
    match value {
        Some(text) => JsValue::from_str(&text),
        None => JsValue::NULL,
    }
}

fn json_js(value: &serde_json::Value) -> Result<JsValue, JsValue> {
    // JSON null must land as JS null (serde-wasm-bindgen's default maps
    // unit/None to undefined, which JSON.stringify and the pure-TS lane's
    // parsed artifacts never produce) — serialize_missing_as_null.
    let serializer = serde_wasm_bindgen::Serializer::new()
        .serialize_maps_as_objects(true)
        .serialize_missing_as_null(true);
    value
        .serialize(&serializer)
        .map_err(|error| JsValue::from_str(&format!("cannot convert the CLDR record: {error}")))
}

fn nullable_json(value: Option<serde_json::Value>) -> Result<JsValue, JsValue> {
    match value {
        Some(value) => json_js(&value),
        None => Ok(JsValue::NULL),
    }
}

/// The runtime collation options: a JS object in the TypeScript
/// surface's shape (`{ strength, caseFirst, caseLevel, numeric,
/// ignorePunctuation }`) or the core's JSON text (snake_case keys).
fn collation_options(value: Option<JsValue>) -> Result<CollationOptions, JsValue> {
    let Some(value) = value else {
        return Ok(CollationOptions::default());
    };
    if value.is_null() || value.is_undefined() {
        return Ok(CollationOptions::default());
    }
    if let Some(text) = value.as_string() {
        return CollationOptions::from_json_str(&text)
            .map_err(|message| JsValue::from_str(&format!("CldrError: {message}")));
    }
    if !value.is_object() {
        return Err(JsValue::from_str(
            "collation options must be an object or a JSON string",
        ));
    }
    let mut normalized = serde_json::Map::new();
    let entries = js_sys::Object::entries(&js_sys::Object::from(value));
    for entry in entries.iter() {
        let entry: js_sys::Array = entry.into();
        let key = entry
            .get(0)
            .as_string()
            .ok_or_else(|| JsValue::from_str("collation option keys must be strings"))?;
        let raw = entry.get(1);
        let core_key = match key.as_str() {
            "strength" => "strength",
            "caseFirst" => "case_first",
            "caseLevel" => "case_level",
            "numeric" => "numeric",
            "ignorePunctuation" => "ignore_punctuation",
            other => {
                return Err(JsValue::from_str(&format!(
                    "CldrError: unknown collation option {other:?}"
                )))
            }
        };
        let converted = if raw.is_null() || raw.is_undefined() {
            serde_json::Value::Null
        } else if let Some(text) = raw.as_string() {
            serde_json::Value::String(text)
        } else if let Some(flag) = raw.as_bool() {
            serde_json::Value::Bool(flag)
        } else {
            return Err(JsValue::from_str(&format!(
                "CldrError: collation option {key:?} must be a string or a boolean"
            )));
        };
        normalized.insert(core_key.to_string(), converted);
    }
    let text = serde_json::Value::Object(normalized).to_string();
    CollationOptions::from_json_str(&text)
        .map_err(|message| JsValue::from_str(&format!("CldrError: {message}")))
}

fn ordering_code(ordering: Ordering) -> i32 {
    match ordering {
        Ordering::Less => -1,
        Ordering::Equal => 0,
        Ordering::Greater => 1,
    }
}

// ---------------------------------------------------------------- plural

/// The CLDR plural category for a number in a locale: "zero", "one",
/// "two", "few", "many" or "other". The number is text ("1", "1.5",
/// "-3") so decimal operands keep their precision. `pluralType`
/// selects the CLDR table: "cardinal" (the default) or "ordinal".
#[wasm_bindgen]
pub fn plural_category(
    number: &str,
    locale: Option<String>,
    plural_type: Option<String>,
) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    let plural_type = text_or(plural_type, "cardinal");
    // `plural_category` is the core's top-level function (its `cldr_data`
    // re-export list predates it); the same evaluator Fluent's numeric
    // plural select uses.
    rhoella::plural_category(number, &locale, &plural_type).map_err(js_error)
}

/// The plural rule table for a locale (`{ "one": "i = 1 and v = 0", … }`
/// in CLDR evaluation order), cardinal by default; `null` when the
/// locale is not in the package (the caller falls back to "other").
#[wasm_bindgen]
pub fn plural_rules(locale: &str, plural_type: Option<String>) -> Result<JsValue, JsValue> {
    let plural_type = text_or(plural_type, "cardinal");
    let Some(rules) =
        rhoella::cldr_data::plural_rules(locale, &plural_type).map_err(js_error)?
    else {
        return Ok(JsValue::NULL);
    };
    let mut table = serde_json::Map::new();
    for (category, rule) in rules {
        table.insert(category, serde_json::Value::String(rule));
    }
    json_js(&serde_json::Value::Object(table))
}

/// The CLDR plural category for a range (TR35 plural-ranges): each of
/// `start` / `end` is a number (its category derives through the plural
/// rules) or a category name; a pair the table omits falls to the TR35
/// default — the end category.
#[wasm_bindgen]
pub fn plural_range(start: &str, end: &str, locale: Option<String>) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    rhoella::cldr_data::plural_range(start, end, &locale).map_err(js_error)
}

// ------------------------------------------------------------------ list

/// Join already-localized items with the locale's listPattern.
/// `conj` is "and" (the default), "or" or "unit"; `style` is "standard"
/// (the default), "short" or "narrow". A locale or width the package
/// lacks falls back to the base type, then to the bare ", " join.
#[wasm_bindgen]
pub fn list(
    items: Vec<String>,
    locale: Option<String>,
    conj: Option<String>,
    style: Option<String>,
) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    let conj = text_or(conj, "and");
    let style = text_or(style, "standard");
    let items: Vec<&str> = items.iter().map(String::as_str).collect();
    rhoella::cldr_data::list(&items, &locale, &conj, &style).map_err(js_error)
}

/// The baked listPattern tables (`{ locale: { types: … } }`) — the
/// catalog-addressable data surface behind `list`.
#[wasm_bindgen]
pub fn list_patterns() -> Result<JsValue, JsValue> {
    let patterns = rhoella::cldr_data::list_patterns().map_err(js_error)?;
    json_js(&patterns)
}

// --------------------------------------------------------- display names

/// The display name for a code (language, script or territory) in a
/// locale: `display_name("de", "fr")` → "allemand". `kind` is
/// "language" (the default), "script" or "territory"; `null` for a code
/// or locale the package lacks.
#[wasm_bindgen]
pub fn display_name(
    code: &str,
    locale: Option<String>,
    kind: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let kind = text_or(kind, "language");
    let name = rhoella::cldr_data::display_name(code, &locale, &kind).map_err(js_error)?;
    Ok(nullable_text(name))
}

/// The code pattern for a display-name kind (`"Language: {0}"`); `null`
/// for a locale the package lacks, loud for an unknown kind.
#[wasm_bindgen]
pub fn code_pattern(kind: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::code_pattern(kind, &locale).map_err(js_error)?,
    ))
}

/// The three CLDR patterns a host composes localized display names with:
/// `locale_pattern`, `locale_separator` and `locale_key_type_pattern`;
/// `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn locale_display_pattern(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::locale_display_pattern(&locale).map_err(js_error)?)
}

/// The subdivision display names record through the subtag ladder
/// (`names`, `locale`, `inherited_from`); `null` for a locale the
/// package carries none for.
#[wasm_bindgen]
pub fn subdivision_names(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::subdivision_names(&locale).map_err(js_error)?)
}

/// One subdivision display name; `null` for an unknown code or locale.
#[wasm_bindgen]
pub fn subdivision_name(code: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::subdivision_name(code, &locale).map_err(js_error)?,
    ))
}

// ---------------------------------------------------------------- number

/// The number-symbol record for a locale (decimal/group/plus/minus/
/// percent signs, minimumGroupingDigits, the decimal pattern); `null`
/// for a locale the package lacks.
#[wasm_bindgen]
pub fn number_symbols(locale: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::number_symbols(locale).map_err(js_error)?)
}

/// The number config for a locale: the symbol record plus `patterns`
/// and `grouping` with `minimumGroupingDigits` as a number; `null` for
/// a locale the package lacks.
#[wasm_bindgen]
pub fn number_format(locale: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::number_format(locale).map_err(js_error)?)
}

/// The remaining number config for a locale: the scientific pattern, the
/// rational patterns and the misc patterns (approximately / atLeast /
/// atMost / range); `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn number_patterns(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::number_patterns(&locale).map_err(js_error)?)
}

/// The per-numbering-system symbol record for a locale; `null` for an
/// unknown system or locale.
#[wasm_bindgen]
pub fn number_symbols_for(
    locale: &str,
    numbering_system: Option<String>,
) -> Result<JsValue, JsValue> {
    let numbering_system = text_or(numbering_system, "latn");
    nullable_json(
        rhoella::cldr_data::number_symbols_for(locale, &numbering_system).map_err(js_error)?,
    )
}

/// The compact decimal patterns (short/long magnitude maps); `null` for
/// a locale the package lacks.
#[wasm_bindgen]
pub fn compact_decimal_formats(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::compact_decimal_formats(&locale).map_err(js_error)?)
}

/// One compact decimal pattern for a magnitude, a count key (a plural
/// category or CLDR's literal "1") and a style ("short" by default).
#[wasm_bindgen]
pub fn compact_decimal_pattern(
    locale: &str,
    magnitude: &str,
    count: Option<String>,
    style: Option<String>,
) -> Result<JsValue, JsValue> {
    let count = text_or(count, "other");
    let style = text_or(style, "short");
    Ok(nullable_text(
        rhoella::cldr_data::compact_decimal_pattern(locale, magnitude, &count, &style)
            .map_err(js_error)?,
    ))
}

/// The currency spacing rules for a locale; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn currency_spacing(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::currency_spacing(&locale).map_err(js_error)?)
}

/// The numbering-system registry record for a code; `null` for an
/// unknown code.
#[wasm_bindgen]
pub fn numbering_system(code: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::numbering_system(code).map_err(js_error)?)
}

/// The whole numbering-system registry (97 CLDR systems keyed by code).
#[wasm_bindgen]
pub fn numbering_systems() -> Result<JsValue, JsValue> {
    let systems = rhoella::cldr_data::numbering_systems().map_err(js_error)?;
    json_js(&systems)
}

/// The locale's default numbering system; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn default_numbering_system(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::default_numbering_system(&locale).map_err(js_error)?,
    ))
}

/// The locale's other numbering systems; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn other_numbering_systems(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::other_numbering_systems(&locale).map_err(js_error)?)
}

// ----------------------------------------------------------------- dates

/// The standard date/time pattern for a kind ("date" the default,
/// "time" or "datetime") and width ("full", "long" the default,
/// "medium" or "short"); `null` for a locale the package lacks, loud
/// for an unknown kind or width.
#[wasm_bindgen]
pub fn date_pattern(
    locale: &str,
    kind: Option<String>,
    format: Option<String>,
) -> Result<JsValue, JsValue> {
    let kind = text_or(kind, "date");
    let format = text_or(format, "long");
    Ok(nullable_text(
        rhoella::cldr_data::date_pattern(locale, &kind, &format).map_err(js_error)?,
    ))
}

/// The pattern for a CLDR skeleton ("yMd" → "M/d/y"); `null` for a
/// skeleton or locale the package lacks.
#[wasm_bindgen]
pub fn date_skeleton(locale: &str, skeleton: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::date_skeleton(locale, skeleton).map_err(js_error)?,
    ))
}

/// The skeleton's greatest-difference map (`{ "d": "MMM d – d, y", … }`);
/// `null` for a locale or skeleton the package lacks.
#[wasm_bindgen]
pub fn date_interval_patterns(locale: &str, skeleton: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::date_interval_patterns(locale, skeleton).map_err(js_error)?)
}

/// The interval pattern for two datetimes whose greatest difference is
/// `greatest_difference` ("y", "M", "d", "H", "m", "a", …) — the
/// skeleton's pattern for that component, or the locale's
/// intervalFormatFallback; `null` for a locale or skeleton the package
/// lacks.
#[wasm_bindgen]
pub fn date_interval_pattern(
    locale: &str,
    skeleton: &str,
    greatest_difference: &str,
) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::date_interval_pattern(locale, skeleton, greatest_difference)
            .map_err(js_error)?,
    ))
}

/// The locale's intervalFormatFallback template ("{0} – {1}"); `null`
/// for a locale the package lacks.
#[wasm_bindgen]
pub fn interval_format_fallback(locale: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::interval_format_fallback(locale).map_err(js_error)?,
    ))
}

/// The field's display name ("day" / "jour"); `null` for a locale the
/// package lacks, loud for an unknown field.
#[wasm_bindgen]
pub fn date_field_name(field: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::date_field_name(field, &locale).map_err(js_error)?,
    ))
}

/// The exact relative for an offset ("yesterday" for day/-1); `null`
/// for offsets the locale lacks an exact form for.
#[wasm_bindgen]
pub fn relative_date(field: &str, offset: i32, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::relative_date(field, offset, &locale).map_err(js_error)?,
    ))
}

/// The relative-time pattern for a count ("{0} days ago"); `direction`
/// is "future" (the default) or "past".
#[wasm_bindgen]
pub fn relative_time_pattern(
    field: &str,
    count: &str,
    locale: Option<String>,
    direction: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let direction = text_or(direction, "future");
    Ok(nullable_text(
        rhoella::cldr_data::relative_time_pattern(field, count, &locale, &direction)
            .map_err(js_error)?,
    ))
}

/// The locale's day-period rules (the CLDR dayPeriodRuleSet); `null`
/// for a locale the package lacks.
#[wasm_bindgen]
pub fn day_period_rules(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::day_period_rules(&locale).map_err(js_error)?)
}

/// The day period for a time ("14:30" → "pm"); `ruleType` is "format"
/// (the default) or "selection".
#[wasm_bindgen]
pub fn day_period(
    time: &str,
    locale: Option<String>,
    rule_type: Option<String>,
) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    let rule_type = text_or(rule_type, "format");
    rhoella::cldr_data::day_period(time, &locale, &rule_type).map_err(js_error)
}

/// The gregorian calendar symbol tables for a locale (months, days,
/// dayPeriods, quarters, eras); `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn calendar_symbols(locale: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::calendar_symbols(locale).map_err(js_error)?)
}

/// The symbol tables for a CLDR calendar in a locale (gregorian plus the
/// sixteen non-gregorian calendars); `null` for a locale the package
/// lacks, loud for an unknown calendar name.
#[wasm_bindgen]
pub fn calendar_symbols_in(locale: &str, calendar: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::calendar_symbols_in(locale, calendar).map_err(js_error)?)
}

/// The locale's preferred calendar list (first entry the default);
/// `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn calendar_preference(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::calendar_preference(&locale).map_err(js_error)?)
}

/// The supplemental timeData record for a locale; `null` for a locale
/// the package lacks.
#[wasm_bindgen]
pub fn time_data(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::time_data(&locale).map_err(js_error)?)
}

/// The resolved week-data record for a locale (first_day, min_days,
/// weekend_start, weekend_end, week_of_preference); `null` for a locale
/// the package lacks.
#[wasm_bindgen]
pub fn week_data(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::week_data(&locale).map_err(js_error)?)
}

/// The per-locale CLDR delimiters (quotation_start/end and the
/// alternate quotation marks); `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn delimiters(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::delimiters(&locale).map_err(js_error)?)
}

// ------------------------------------------------------------ time zones

/// The localized name for a time zone; `width` is "long" (the default)
/// or "short", `kind` is "generic" (the default), "standard" or
/// "daylight". `null` for a zone or locale the package lacks.
#[wasm_bindgen]
pub fn time_zone_name(
    zone: &str,
    locale: Option<String>,
    width: Option<String>,
    kind: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let width = text_or(width, "long");
    let kind = text_or(kind, "generic");
    Ok(nullable_text(
        rhoella::cldr_data::time_zone_name(zone, &locale, &width, &kind).map_err(js_error)?,
    ))
}

/// The locale's exemplar city for a time zone; `null` for a zone or
/// locale the package lacks.
#[wasm_bindgen]
pub fn time_zone_exemplar_city(zone: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::time_zone_exemplar_city(zone, &locale).map_err(js_error)?,
    ))
}

/// The localized name of a CLDR metazone; `null` for a metazone or
/// locale the package lacks, loud for an unknown width or kind.
#[wasm_bindgen]
pub fn metazone_name(
    metazone: &str,
    locale: Option<String>,
    width: Option<String>,
    kind: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let width = text_or(width, "long");
    let kind = text_or(kind, "generic");
    Ok(nullable_text(
        rhoella::cldr_data::metazone_name(metazone, &locale, &width, &kind).map_err(js_error)?,
    ))
}

/// The locale's time zone format templates; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn time_zone_formats(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::time_zone_formats(&locale).map_err(js_error)?)
}

/// The current metazone of a time zone (the derived zone → metazone
/// map); `null` for a zone the package does not map.
#[wasm_bindgen]
pub fn time_zone_metazone(zone: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::time_zone_metazone(zone).map_err(js_error)?,
    ))
}

// ----------------------------------------------------------------- units

/// The unit's display name ("kilometers") in a locale and form ("long"
/// the default, "short" or "narrow"); `null` for a locale the package
/// lacks, loud for a unit the package does not carry.
#[wasm_bindgen]
pub fn unit_name(
    unit: &str,
    locale: Option<String>,
    form: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "long");
    Ok(nullable_text(
        rhoella::cldr_data::unit_name(unit, &locale, &form).map_err(js_error)?,
    ))
}

/// The unit's pattern for a count ("{0} kilometers"): the count is a
/// number (its plural category derives) or a category name; `null` for
/// a locale the package lacks.
#[wasm_bindgen]
pub fn unit_pattern(
    unit: &str,
    count: &str,
    locale: Option<String>,
    form: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "long");
    Ok(nullable_text(
        rhoella::cldr_data::unit_pattern(unit, count, &locale, &form).map_err(js_error)?,
    ))
}

/// A compound pattern: `per` ("{0} per {1}"), `times` ("{0}-{1}"),
/// `power2` ("square {0}") or `power3` ("cubic {0}"). `count` selects
/// the per-category form of a power (pass null or undefined for the
/// bare pattern); `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn unit_compound_pattern(
    compound: &str,
    count: Option<String>,
    locale: Option<String>,
    form: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "long");
    Ok(nullable_text(
        rhoella::cldr_data::unit_compound_pattern(compound, count.as_deref(), &locale, &form)
            .map_err(js_error)?,
    ))
}

/// The mixed-unit composition (TR35 Unit Sequences): join already-
/// localized unit quantities with the locale's unit listPattern at the
/// width the form names ("long" the default, "short" or "narrow").
#[wasm_bindgen]
pub fn unit_sequence(
    items: Vec<String>,
    locale: Option<String>,
    form: Option<String>,
) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "long");
    let items: Vec<&str> = items.iter().map(String::as_str).collect();
    rhoella::cldr_data::unit_sequence(&items, &locale, &form).map_err(js_error)
}

/// The CLDR durationUnit pattern for a skeleton type ("hm", "hms" or
/// "ms"); `null` for a locale the package lacks, loud for an unknown
/// type.
#[wasm_bindgen]
pub fn duration_pattern(kind: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::duration_pattern(kind, &locale).map_err(js_error)?,
    ))
}

/// The coordinateUnit display name per form; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn coordinate_unit_name(
    locale: Option<String>,
    form: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "long");
    Ok(nullable_text(
        rhoella::cldr_data::coordinate_unit_name(&locale, &form).map_err(js_error)?,
    ))
}

/// The coordinateUnit direction template ("{0} east") for east, north,
/// south or west per form; `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn coordinate_unit_pattern(
    direction: &str,
    locale: Option<String>,
    form: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "long");
    Ok(nullable_text(
        rhoella::cldr_data::coordinate_unit_pattern(direction, &locale, &form)
            .map_err(js_error)?,
    ))
}

/// The unit preferences for every category in a locale; `null` for a
/// locale the package lacks.
#[wasm_bindgen]
pub fn unit_preferences(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::unit_preferences(&locale).map_err(js_error)?)
}

/// The unit preference usage list for a category ("length", "mass", …)
/// and usage ("default", "road", …); `null` for a locale the package
/// lacks, loud for an unknown category.
#[wasm_bindgen]
pub fn unit_preference(
    category: &str,
    locale: Option<String>,
    usage: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let usage = text_or(usage, "default");
    nullable_json(
        rhoella::cldr_data::unit_preference(category, &locale, &usage).map_err(js_error)?,
    )
}

/// The unit's grammatical gender; `null` when the entry carries none.
#[wasm_bindgen]
pub fn unit_gender(
    unit: &str,
    locale: Option<String>,
    form: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "long");
    Ok(nullable_text(
        rhoella::cldr_data::unit_gender(unit, &locale, &form).map_err(js_error)?,
    ))
}

/// The case-qualified unit pattern for a grammatical case and count
/// (a number or a plural-category name); `null` when the entry carries
/// none.
#[wasm_bindgen]
pub fn unit_grammatical_pattern(
    unit: &str,
    count: &str,
    grammatical_case: &str,
    locale: Option<String>,
    form: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "long");
    Ok(nullable_text(
        rhoella::cldr_data::unit_grammatical_pattern(unit, count, &locale, &form, grammatical_case)
            .map_err(js_error)?,
    ))
}

// -------------------------------------------------------------- currency

/// The currency's display name ("US Dollar") in a locale; `null` for a
/// locale the package lacks.
#[wasm_bindgen]
pub fn currency_name(code: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::currency_name(code, &locale).map_err(js_error)?,
    ))
}

/// The currency's symbol; `form` is "standard" (the default) or
/// "narrow". CLDR's fallback laws apply (a missing narrow symbol
/// resolves to the standard symbol; a currency CLDR ships no symbol for
/// resolves to its ISO-4217 code). `null` for a locale the package
/// lacks.
#[wasm_bindgen]
pub fn currency_symbol(
    code: &str,
    locale: Option<String>,
    form: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let form = text_or(form, "standard");
    Ok(nullable_text(
        rhoella::cldr_data::currency_symbol(code, &locale, &form).map_err(js_error)?,
    ))
}

/// The currency's amount pattern for a count ("{0} US dollar"); `null`
/// for a locale the package lacks.
#[wasm_bindgen]
pub fn currency_pattern(
    code: &str,
    count: &str,
    locale: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::currency_pattern(code, count, &locale).map_err(js_error)?,
    ))
}

/// The currency fraction metadata (digits, rounding, cashDigits,
/// cashRounding); loud for an unknown code.
#[wasm_bindgen]
pub fn currency_fraction(code: &str) -> Result<JsValue, JsValue> {
    let record = rhoella::cldr_data::currency_fraction(code).map_err(js_error)?;
    json_js(&record)
}

// ------------------------------------------------------------- collation

/// Byte-level collation of two strings under the locale's collation
/// (root when `locale` is omitted or has no tailoring): -1, 0 or 1.
/// `options` takes the runtime collation options object
/// (`{ strength, caseFirst, caseLevel, numeric, ignorePunctuation }`)
/// or the core's JSON text.
#[wasm_bindgen]
pub fn collation_compare(
    a: &str,
    b: &str,
    locale: Option<String>,
    options: Option<JsValue>,
) -> Result<i32, JsValue> {
    let has_options = options
        .as_ref()
        .map(|value| !value.is_null() && !value.is_undefined())
        .unwrap_or(false);
    let ordering = if has_options {
        let options = collation_options(options)?;
        rhoella::cldr_data::collation_compare_with(a, b, locale.as_deref(), &options)
    } else {
        rhoella::cldr_data::collation_compare(a, b, locale.as_deref())
    }
    .map_err(js_error)?;
    Ok(ordering_code(ordering))
}

/// The UCA sort key bytes for one string under the locale's collation
/// (root when `locale` is omitted) as a Uint8Array; `options` as in
/// `collation_compare` (with options the key uses the fixed-width
/// encoding).
#[wasm_bindgen]
pub fn collation_sort_key(
    input: &str,
    locale: Option<String>,
    options: Option<JsValue>,
) -> Result<Vec<u8>, JsValue> {
    let has_options = options
        .as_ref()
        .map(|value| !value.is_null() && !value.is_undefined())
        .unwrap_or(false);
    if has_options {
        let options = collation_options(options)?;
        rhoella::cldr_data::collation_sort_key_with(input, locale.as_deref(), &options)
            .map_err(js_error)
    } else {
        rhoella::cldr_data::collation_sort_key(input, locale.as_deref()).map_err(js_error)
    }
}

/// Collation-based substring search: the first match of `needle` in
/// `haystack` under the options — `[start, end]` as code-point offsets
/// into haystack (end exclusive) — or `null`.
#[wasm_bindgen]
pub fn collation_search(
    haystack: &str,
    needle: &str,
    locale: Option<String>,
    options: Option<JsValue>,
) -> Result<JsValue, JsValue> {
    let options = collation_options(options)?;
    let found = rhoella::cldr_data::collation_search(haystack, needle, locale.as_deref(), &options)
        .map_err(js_error)?;
    match found {
        Some((start, end)) => {
            let array = js_sys::Array::new();
            array.push(&JsValue::from_f64(start as f64));
            array.push(&JsValue::from_f64(end as f64));
            Ok(array.into())
        }
        None => Ok(JsValue::NULL),
    }
}

/// The collation-component parent override of a locale, or `null`.
#[wasm_bindgen]
pub fn collation_parent(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::collation_parent(&locale).map_err(js_error)?,
    ))
}

// ---------------------------------------------------------------- locale

/// The canonicalized locale id (TR35 Annex C: syntax canonicalization,
/// the BCP 47 legacy rules and the Alias Rules loop).
#[wasm_bindgen]
pub fn canonical_locale(locale: Option<String>) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    rhoella::cldr_data::canonical_locale(&locale).map_err(js_error)
}

/// The CLDR parent of a locale (the explicit parentLocale override, the
/// nonlikely-script rule, or the default truncation); always a string.
#[wasm_bindgen]
pub fn parent_locale(locale: Option<String>) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    rhoella::cldr_data::parent_locale(&locale).map_err(js_error)
}

/// TR35 Add Likely Subtags: the most likely full lang-Script-Region
/// form, or `null` when no lookup entry matches.
#[wasm_bindgen]
pub fn maximize_locale(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::maximize_locale(&locale).map_err(js_error)?,
    ))
}

/// TR35 Remove Likely Subtags; `favor` is "region" (the default) or
/// "script".
#[wasm_bindgen]
pub fn minimize_locale(locale: Option<String>, favor: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let favor = text_or(favor, "region");
    Ok(nullable_text(
        rhoella::cldr_data::minimize_locale(&locale, &favor).map_err(js_error)?,
    ))
}

/// The CLDR language-matching tables.
#[wasm_bindgen]
pub fn language_matching() -> Result<JsValue, JsValue> {
    let tables = rhoella::cldr_data::language_matching().map_err(js_error)?;
    json_js(&tables)
}

/// The language-matching distance between a desired and a supported
/// language tag.
#[wasm_bindgen]
pub fn language_match_distance(desired: &str, supported: &str) -> Result<f64, JsValue> {
    let distance = rhoella::cldr_data::language_match_distance(desired, supported)
        .map_err(js_error)?;
    Ok(distance as f64)
}

/// The locale layout facts (character_order, line_order); `null` for a
/// locale the package lacks.
#[wasm_bindgen]
pub fn locale_layout(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::locale_layout(&locale).map_err(js_error)?)
}

/// The measurement vocabulary for a locale (measurement_system,
/// temperature_system, paper_size); `null` for a locale the package
/// lacks.
#[wasm_bindgen]
pub fn measurement_data(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::measurement_data(&locale).map_err(js_error)?)
}

/// The Unicode locale extension (-u-) keywords of a locale id; `null`
/// when the locale carries no -u- extension.
#[wasm_bindgen]
pub fn locale_keywords(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::locale_keywords(&locale).map_err(js_error)?)
}

// ------------------------------------------------------------------ RBNF

/// The baked RBNF artifact for a locale; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn rbnf(locale: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::rbnf(locale).map_err(js_error)?)
}

/// The locale's public RBNF rulesets and the citation roles (cardinal /
/// ordinal, null where CLDR has none); loud for a locale the package
/// lacks.
#[wasm_bindgen]
pub fn rbnf_rulesets(locale: &str) -> Result<JsValue, JsValue> {
    let rulesets = rhoella::cldr_data::rbnf_rulesets(locale).map_err(js_error)?;
    json_js(&rulesets)
}

fn rbnf_number(number: f64) -> Result<Option<i128>, JsValue> {
    if !number.is_finite() {
        return Err(JsValue::from_str("CldrError: the number must be finite"));
    }
    if number.fract() == 0.0 && number.abs() < 1.0e38 {
        Ok(Some(number as i128))
    } else {
        Ok(None)
    }
}

/// Spell a number with the locale's RBNF rules. `ruleset` defaults to
/// "spellout-cardinal" (the locale's citation cardinal); a non-integer
/// number renders through the decimal subset ("one point five").
#[wasm_bindgen]
pub fn spellout(
    number: f64,
    locale: Option<String>,
    ruleset: Option<String>,
) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    let ruleset = text_or(ruleset, "spellout-cardinal");
    match rbnf_number(number)? {
        Some(integer) => rhoella::cldr_data::spellout(integer, &locale, &ruleset).map_err(js_error),
        None => rhoella::cldr_data::spellout_decimal(&format!("{number}"), &locale, &ruleset)
            .map_err(js_error),
    }
}

/// The ordinal surface: `ordinal(1, "en-US")` → "first". `ruleset`
/// defaults to "spellout-ordinal" (the locale's citation ordinal).
#[wasm_bindgen]
pub fn ordinal(
    number: f64,
    locale: Option<String>,
    ruleset: Option<String>,
) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    let ruleset = text_or(ruleset, "spellout-ordinal");
    match rbnf_number(number)? {
        Some(integer) => rhoella::cldr_data::ordinal(integer, &locale, &ruleset).map_err(js_error),
        None => rhoella::cldr_data::ordinal_decimal(&format!("{number}"), &locale, &ruleset)
            .map_err(js_error),
    }
}

/// The decimal spellout surface: the number as canonical decimal text
/// ("3.5", "-0.25").
#[wasm_bindgen]
pub fn spellout_decimal(
    number: &str,
    locale: Option<String>,
    ruleset: Option<String>,
) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    let ruleset = text_or(ruleset, "spellout-cardinal");
    rhoella::cldr_data::spellout_decimal(number, &locale, &ruleset).map_err(js_error)
}

/// The decimal ordinal surface: the number as canonical decimal text.
#[wasm_bindgen]
pub fn ordinal_decimal(
    number: &str,
    locale: Option<String>,
    ruleset: Option<String>,
) -> Result<String, JsValue> {
    let locale = text_or(locale, "en-US");
    let ruleset = text_or(ruleset, "spellout-ordinal");
    rhoella::cldr_data::ordinal_decimal(number, &locale, &ruleset).map_err(js_error)
}

// ------------------------------------------------- supplemental families

/// The territory containment record for a container code; `null` for
/// an unknown code.
#[wasm_bindgen]
pub fn territory_containment(code: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::territory_containment(code).map_err(js_error)?)
}

/// The regions a container code contains; `null` for an unknown code.
#[wasm_bindgen]
pub fn territory_contains(code: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::territory_contains(code).map_err(js_error)?)
}

/// The containers that contain a region code.
#[wasm_bindgen]
pub fn territory_containers(code: &str) -> Result<Vec<String>, JsValue> {
    rhoella::cldr_data::territory_containers(code).map_err(js_error)
}

/// The IANA time zone ids a Windows zone id maps to in a territory
/// ("001" by default); `null` for an unknown id.
#[wasm_bindgen]
pub fn windows_zone(windows_id: &str, territory: Option<String>) -> Result<JsValue, JsValue> {
    let territory = text_or(territory, "001");
    nullable_json(rhoella::cldr_data::windows_zone(windows_id, &territory).map_err(js_error)?)
}

/// The Windows → IANA time zone mapping table.
#[wasm_bindgen]
pub fn windows_zones() -> Result<JsValue, JsValue> {
    let zones = rhoella::cldr_data::windows_zones().map_err(js_error)?;
    json_js(&zones)
}

/// The Windows zone name for an IANA time zone id; `null` for an
/// unknown id.
#[wasm_bindgen]
pub fn windows_zone_name(iana_id: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::windows_zone_name(iana_id).map_err(js_error)?,
    ))
}

/// The subdivision containment record for a container code; `null` for
/// an unknown code.
#[wasm_bindgen]
pub fn subdivision_contains(code: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::subdivision_contains(code).map_err(js_error)?)
}

/// The container that contains a subdivision code; `null` for an
/// unknown code.
#[wasm_bindgen]
pub fn subdivision_container(code: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::subdivision_container(code).map_err(js_error)?,
    ))
}

/// The whole subdivision containment table.
#[wasm_bindgen]
pub fn subdivision_containment() -> Result<JsValue, JsValue> {
    let table = rhoella::cldr_data::subdivision_containment().map_err(js_error)?;
    json_js(&table)
}

/// The character fallbacks for a code point; `null` when none.
#[wasm_bindgen]
pub fn character_fallback(code: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::character_fallback(code).map_err(js_error)?)
}

/// The whole character fallback table.
#[wasm_bindgen]
pub fn character_fallbacks() -> Result<JsValue, JsValue> {
    let table = rhoella::cldr_data::character_fallbacks().map_err(js_error)?;
    json_js(&table)
}

/// The grammatical-features tables (features, derivations, policies).
#[wasm_bindgen]
pub fn grammatical_data() -> Result<JsValue, JsValue> {
    let data = rhoella::cldr_data::grammatical_data().map_err(js_error)?;
    json_js(&data)
}

/// The grammatical features for a locale; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn grammatical_features(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::grammatical_features(&locale).map_err(js_error)?)
}

/// The grammatical derivations for a locale.
#[wasm_bindgen]
pub fn grammatical_derivations(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let data = rhoella::cldr_data::grammatical_derivations(&locale).map_err(js_error)?;
    json_js(&data)
}

/// The grammatical gender of a person list role for a locale; `null`
/// when the locale declares none.
#[wasm_bindgen]
pub fn person_list_gender(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::person_list_gender(&locale).map_err(js_error)?,
    ))
}

/// The emoji annotation record for one emoji (default keywords and the
/// tts name); `null` when no candidate locale carries the key.
#[wasm_bindgen]
pub fn emoji_annotation(emoji: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::emoji_annotation(emoji, &locale).map_err(js_error)?)
}

/// The whole emoji annotation map for a locale; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn emoji_annotations(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::emoji_annotations(&locale).map_err(js_error)?)
}

/// The derived emoji annotation record for one emoji; `null` when none.
#[wasm_bindgen]
pub fn emoji_derived_annotation(emoji: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::emoji_derived_annotation(emoji, &locale).map_err(js_error)?)
}

/// The whole derived emoji annotation map for a locale; `null` for a
/// locale the package lacks.
#[wasm_bindgen]
pub fn emoji_derived_annotations(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::emoji_derived_annotations(&locale).map_err(js_error)?)
}

/// The BCP 47 keyword table (the u- and t- extension keys and values).
#[wasm_bindgen]
pub fn bcp47_keywords() -> Result<JsValue, JsValue> {
    let table = rhoella::cldr_data::bcp47_keywords().map_err(js_error)?;
    json_js(&table)
}

/// One BCP 47 keyword's values; `null` for an unknown key.
#[wasm_bindgen]
pub fn bcp47_keyword(key: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::bcp47_keyword(key).map_err(js_error)?)
}

/// The subdivision alias record for a code; `null` when none.
#[wasm_bindgen]
pub fn subdivision_alias(code: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::subdivision_alias(code).map_err(js_error)?)
}

/// The time zone alias record for an IANA zone id; `null` when none.
#[wasm_bindgen]
pub fn zone_alias(zone_id: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::cldr_data::zone_alias(zone_id).map_err(js_error)?)
}

/// The person-names record for a locale; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn person_names(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::person_names(&locale).map_err(js_error)?)
}

/// The default person-name order for a locale ("givenFirst" /
/// "surnameFirst"); `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn person_name_order(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::person_name_order(&locale).map_err(js_error)?,
    ))
}

/// One person-name pattern from the personName graph; the options
/// default to the locale's own order / length / formality and the
/// "referring" usage.
#[wasm_bindgen]
pub fn person_name_pattern(
    locale: Option<String>,
    order: Option<String>,
    length: Option<String>,
    usage: Option<String>,
    formality: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    Ok(nullable_text(
        rhoella::cldr_data::person_name_pattern(
            &locale,
            order.as_deref(),
            length.as_deref(),
            usage.as_deref(),
            formality.as_deref(),
        )
        .map_err(js_error)?,
    ))
}

/// The segmentation rules for a locale; `null` for a locale the package
/// lacks.
#[wasm_bindgen]
pub fn segmentations(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::segmentations(&locale).map_err(js_error)?)
}

/// The sentence suppressions for a locale; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn sentence_suppressions(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::sentence_suppressions(&locale).map_err(js_error)?)
}

/// The context transforms for a locale (usage → context → transform);
/// `null` for a locale the package lacks.
#[wasm_bindgen]
pub fn context_transforms(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::context_transforms(&locale).map_err(js_error)?)
}

/// One context transform (a usage in a context: "stand_alone" /
/// "ui_list_or_menu"); `null` when the locale, usage or context has no
/// entry.
#[wasm_bindgen]
pub fn context_transform(
    locale: &str,
    usage: &str,
    context: &str,
) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::context_transform(locale, usage, context).map_err(js_error)?,
    ))
}

/// The character labels for a locale ({labels, patterns}); `null` for a
/// locale the package lacks.
#[wasm_bindgen]
pub fn character_labels(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::character_labels(&locale).map_err(js_error)?)
}

/// One character label; `null` when the locale has none.
#[wasm_bindgen]
pub fn character_label(locale: &str, key: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::character_label(locale, key).map_err(js_error)?,
    ))
}

/// One character label pattern; `null` when the locale has none.
#[wasm_bindgen]
pub fn character_label_pattern(locale: &str, key: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::character_label_pattern(locale, key).map_err(js_error)?,
    ))
}

/// The typographic names for a locale; `null` for a locale the package
/// lacks.
#[wasm_bindgen]
pub fn typographic_names(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::typographic_names(&locale).map_err(js_error)?)
}

/// One typographic name; `null` when none.
#[wasm_bindgen]
pub fn typographic_name(locale: &str, code: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::cldr_data::typographic_name(locale, code).map_err(js_error)?,
    ))
}

/// The exemplar characters for a locale; `null` for a locale the
/// package lacks.
#[wasm_bindgen]
pub fn exemplar_characters(locale: Option<String>) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    nullable_json(rhoella::cldr_data::exemplar_characters(&locale).map_err(js_error)?)
}

/// The CLDR regional-grouping scope paths.
#[wasm_bindgen]
pub fn rg_scope() -> Result<JsValue, JsValue> {
    let scope = rhoella::cldr_data::rg_scope().map_err(js_error)?;
    json_js(&scope)
}

// --------------------------------------------------------------- package

/// The pinned CLDR release of the attached package (e.g. "49.1.0").
#[wasm_bindgen]
pub fn release() -> Result<String, JsValue> {
    rhoella::cldr_data::release().map_err(js_error)
}

/// The locale set the attached package's manifest declares.
#[wasm_bindgen]
pub fn locales() -> Result<Vec<String>, JsValue> {
    rhoella::cldr_data::locales().map_err(js_error)
}

/// Verify the seal of every artifact the manifest lists: each must be
/// registered and its sha256 must match. `true` when the package
/// verifies; a missing or tampered artifact is a JS error. (The wasm
/// seam carries no baked binaries — the JSON sources are the package.)
#[wasm_bindgen]
pub fn verify() -> Result<bool, JsValue> {
    rhoella::cldr_data::verify().map_err(js_error)
}

// ------------------------------------------------- segmentation, transforms, unit conversion
//
// The Unicode text segmentation (rhoella/rhoella#442), CLDR transform
// (rhoella/rhoella#445) and unit-conversion (rhoella/rhoella#445)
// surfaces over the same attached package. Required artifacts (attach
// with set_cldr_manifest + add_cldr_artifact):
//   - grapheme_boundaries / word_boundaries / sentence_boundaries /
//     line_break_opportunities / segment: segmentation-rules.json and
//     unicode-properties.json (the locale override sections live inside
//     segmentation-rules.json; an absent artifact is a CldrError).
//     When the manifest lists break-dfa.json the core also reads it —
//     the break-DFA fast path (rhoella-cldr#179), with the rule engine
//     as the fallback where the fast path cannot answer;
//   - transforms / transform_lookup / transliterate: transforms.json and
//     unicode-properties.json (the predefined NFC/NFD/NFKC/NFKD/Lower/
//     Upper/Title/Null/Remove operations need no data; the core's
//     normalization tables are compiled in, so it never reads
//     normalization.json — the pure-TS reader does);
//   - convert_unit / convert_unit_to_parts / unit_quantity:
//     unit-conversion.json;
//   - convert_unit_to_preferred: unit-conversion.json and
//     unit-preferences.json.
// Offset lists are plain JS number arrays (Unicode code point offsets,
// the core's convention) and `segment` a JS array of strings; JSON
// results are plain JS objects (maps as objects, missing as null) —
// the shapes the TypeScript lane returns.

fn offsets_js(offsets: Vec<usize>) -> JsValue {
    let array = js_sys::Array::new();
    for offset in offsets {
        array.push(&JsValue::from_f64(offset as f64));
    }
    array.into()
}

/// The UAX #29 extended grapheme-cluster boundaries of `text` as
/// Unicode code point offsets (always starting with 0 and ending with
/// the text length; `[0]` for the empty text); `locale` selects a baked
/// CLDR override section when the package carries one.
#[wasm_bindgen]
pub fn grapheme_boundaries(text: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    rhoella::grapheme_boundaries(text, locale.as_deref())
        .map(offsets_js)
        .map_err(js_error)
}

/// The UAX #29 word boundaries of `text` as Unicode code point offsets.
#[wasm_bindgen]
pub fn word_boundaries(text: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    rhoella::word_boundaries(text, locale.as_deref())
        .map(offsets_js)
        .map_err(js_error)
}

/// The UAX #29 sentence boundaries of `text` as Unicode code point
/// offsets. (The CLDR abbreviation suppressions are the separate
/// `sentence_suppressions` vocabulary.)
#[wasm_bindgen]
pub fn sentence_boundaries(text: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    rhoella::sentence_boundaries(text, locale.as_deref())
        .map(offsets_js)
        .map_err(js_error)
}

/// The UAX #14 line-break opportunities of `text` as Unicode code point
/// offsets (no 0 — LB2 never breaks at the start — ending with the text
/// length; `[]` for the empty text).
#[wasm_bindgen]
pub fn line_break_opportunities(text: &str, locale: Option<String>) -> Result<JsValue, JsValue> {
    rhoella::line_break_opportunities(text, locale.as_deref())
        .map(offsets_js)
        .map_err(js_error)
}

/// The segments of `text` cut at its boundaries: `kind` is "grapheme",
/// "word", "sentence" or "line" (the reference's aliases accepted); an
/// unknown kind is a CldrError.
#[wasm_bindgen]
pub fn segment(text: &str, kind: &str, locale: Option<String>) -> Result<Vec<String>, JsValue> {
    rhoella::segment(text, kind, locale.as_deref()).map_err(js_error)
}

/// The CLDR transform catalogue (rhoella/rhoella#445): the 380 baked
/// transforms sorted by id with their metadata and `supported` flag.
#[wasm_bindgen]
pub fn transforms() -> Result<JsValue, JsValue> {
    let catalogue = rhoella::transforms().map_err(js_error)?;
    json_js(&catalogue)
}

/// Resolve a transform id through the baked alias index:
/// `{ transform, direction, supported }`, or `null` for an unknown id.
#[wasm_bindgen]
pub fn transform_lookup(id: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::transform_lookup(id).map_err(js_error)?)
}

/// Apply a CLDR transform (or a predefined operation) to `text`
/// (rhoella/rhoella#445).
#[wasm_bindgen]
pub fn transliterate(text: &str, id: &str) -> Result<String, JsValue> {
    rhoella::transliterate(text, id).map_err(js_error)
}

/// Convert a value between two CLDR unit ids (rhoella/rhoella#445);
/// returns the decimal string.
#[wasm_bindgen]
pub fn convert_unit(value: &str, from: &str, to: &str) -> Result<String, JsValue> {
    rhoella::convert_unit(value, from, to).map_err(js_error)
}

/// A target unit id, or an array of unit ids (a mixed chain).
fn units_from(value: JsValue) -> Result<Vec<String>, JsValue> {
    if let Some(text) = value.as_string() {
        return Ok(vec![text]);
    }
    if js_sys::Array::is_array(&value) {
        let array = js_sys::Array::from(&value);
        let mut units = Vec::with_capacity(array.length() as usize);
        for item in array.iter() {
            match item.as_string() {
                Some(text) => units.push(text),
                None => {
                    return Err(JsValue::from_str(
                        "to must be a unit id or an array of unit ids",
                    ))
                }
            }
        }
        return Ok(units);
    }
    Err(JsValue::from_str(
        "to must be a unit id or an array of unit ids",
    ))
}

/// Decompose a value into a chain of target units (a mixed unit id like
/// "foot-and-inch", or an array of unit ids): `[{ unit, value }]`.
#[wasm_bindgen]
pub fn convert_unit_to_parts(value: &str, from: &str, to: JsValue) -> Result<JsValue, JsValue> {
    let units = units_from(to)?;
    let refs: Vec<&str> = units.iter().map(String::as_str).collect();
    let parts = rhoella::convert_unit_to_parts(value, from, &refs).map_err(js_error)?;
    json_js(&parts)
}

/// Convert a value to the locale's preferred unit for the input unit's
/// quantity and the usage (`locale` defaults to "en-US", `usage` to
/// "default"): `{ unit, parts: [{ unit, value }] }`.
#[wasm_bindgen]
pub fn convert_unit_to_preferred(
    value: &str,
    from: &str,
    locale: Option<String>,
    usage: Option<String>,
) -> Result<JsValue, JsValue> {
    let locale = text_or(locale, "en-US");
    let preferred = rhoella::convert_unit_to_preferred(value, from, &locale, usage.as_deref())
        .map_err(js_error)?;
    json_js(&preferred)
}

/// The quantity (CLDR unit category) of a unit id ("length" for
/// "kilometer"), or `null` for an unknown unit or one with no quantity.
#[wasm_bindgen]
pub fn unit_quantity(unit: &str) -> Result<JsValue, JsValue> {
    Ok(nullable_text(
        rhoella::unit_quantity(unit).map_err(js_error)?,
    ))
}

// ------------------------------------------------- adjacent-use-case surfaces
//
// The Unicode 18.0.0 case mapping (rhoella/rhoella#495 #496), the
// localization workflow toolkit (#497) and the CLDR supplementary
// register lookups (#498) over the same attached package. Required
// artifacts (attach with set_cldr_manifest + add_cldr_artifact):
//   - case_map: casing.json and unicode-properties.json (the
//     conditional rules read the Unicode properties);
//   - qa_catalog: plural-rules.json for the target locale's plural
//     categories (no target locale reads no data);
//   - diff_catalog, pseudo_localize: no data;
//   - script_metadata: script-metadata.json; territory_info:
//     territory-info.json; primary_zone: primary-zones.json;
//     calendar_data: calendar-data.json; code_mappings:
//     code-mappings.json; language_group / language_groups:
//     language-groups.json.
// JSON results are plain JS objects (maps as objects, missing as null):
// `qa_catalog` returns the findings array and `diff_catalog` the
// changes array — the shapes the TypeScript lane returns (the core's
// report object carries them beside the summary).

/// Unicode 18.0.0 full case mapping of `text` (`upper` / `lower` /
/// `title` / `fold`); the language subtag of `locale` selects the
/// Turkic and Lithuanian SpecialCasing entries, `null`/absent is the
/// root mappings. An unknown kind is an ArgumentError.
#[wasm_bindgen]
pub fn case_map(text: &str, locale: Option<String>, kind: &str) -> Result<String, JsValue> {
    rhoella::case_map(text, locale.as_deref().unwrap_or(""), kind).map_err(js_error)
}

/// Compare a translation catalog with its source: the findings array
/// `[{code, entry, attribute, detail, side}]` in the reference's
/// deterministic order (`source_locale` / `target_locale` nullable; the
/// target locale enables the plural-arm check against the sealed
/// plural rules).
#[wasm_bindgen]
pub fn qa_catalog(
    source: &str,
    target: &str,
    source_locale: Option<String>,
    target_locale: Option<String>,
) -> Result<JsValue, JsValue> {
    let report = rhoella::qa_catalog(
        source,
        target,
        source_locale.as_deref().unwrap_or(""),
        target_locale.as_deref().unwrap_or(""),
    )
    .map_err(js_error)?;
    json_js(report.get("findings").unwrap_or(&serde_json::Value::Null))
}

/// The deterministic change list between two catalog versions: the
/// changes array `[{code, entry, attribute, detail}]`.
#[wasm_bindgen]
pub fn diff_catalog(old: &str, new: &str) -> Result<JsValue, JsValue> {
    let report = rhoella::diff_catalog(old, new).map_err(js_error)?;
    json_js(report.get("changes").unwrap_or(&serde_json::Value::Null))
}

/// Pseudo-localize a text string: the fixed 52-letter accent map of the
/// ASCII letters; everything else is unchanged.
#[wasm_bindgen]
pub fn pseudo_localize(text: &str) -> String {
    rhoella::pseudo_localize(text)
}

/// The CLDR script metadata record for a script code (`Latn`), or
/// `null` (script-metadata.json).
#[wasm_bindgen]
pub fn script_metadata(script: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::script_metadata(script).map_err(js_error)?)
}

/// The CLDR territory info record for a territory code (`DE`), or
/// `null` (territory-info.json).
#[wasm_bindgen]
pub fn territory_info(territory: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::territory_info(territory).map_err(js_error)?)
}

/// The primary IANA time zone of a territory (`DE` → "Europe/Berlin"),
/// or `null` (primary-zones.json).
#[wasm_bindgen]
pub fn primary_zone(territory: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::primary_zone(territory).map_err(js_error)?)
}

/// The CLDR calendar data record for a calendar id (`gregorian`), or
/// `null` (calendar-data.json).
#[wasm_bindgen]
pub fn calendar_data(calendar: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::calendar_data(calendar).map_err(js_error)?)
}

/// The CLDR code mappings record for a territory or currency code, or
/// `null` (code-mappings.json).
#[wasm_bindgen]
pub fn code_mappings(code: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::code_mappings(code).map_err(js_error)?)
}

/// The member codes of a CLDR language group (`gem`), or `null`
/// (language-groups.json).
#[wasm_bindgen]
pub fn language_group(group: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::language_group(group).map_err(js_error)?)
}

/// The CLDR language groups a language code belongs to (`en`), or
/// `null` (language-groups.json by_language).
#[wasm_bindgen]
pub fn language_groups(language: &str) -> Result<JsValue, JsValue> {
    nullable_json(rhoella::language_groups(language).map_err(js_error)?)
}
