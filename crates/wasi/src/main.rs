//! rhoella-wasi (rhoella/rhoella-ts#121): the rhoella Rust core built for
//! WASI 0.3 (`wasm32-wasip3`) — a WebAssembly component artifact for
//! server and edge hosts, the companion of the browser wasm-bindgen build
//! (`crates/wasm`).
//!
//! The host talks to it over stdin/stdout: one JSON request per line, one
//! JSON response per line (`{"ok":true,…}` or `{"ok":false,"error":"…"}`;
//! an `id` field in the request is echoed back). The sealed CLDR package
//! is read from a WASI-preopened directory (`cldr_load`) — the core's
//! directory source, whose every read stays checksum-verified against the
//! manifest seal — and `cldr_verify` runs the full seal check on demand.
//!
//! Ops:
//!   version           — artifact, crate and core versions
//!   cldr_load         — { dir?: "/data", verify?: false } load a sealed package directory
//!   cldr_verify       — verify every artifact in the loaded package against the manifest seal
//!   cldr_release      — the loaded package's CLDR release
//!   cldr_locales      — the loaded package's locale list
//!   cldr_reset        — detach the loaded package
//!   format            — { source | resources[], id, args?, attribute?, locale?, isolating? } — Fluent
//!   mf2_format        — { source, params?, locale?, bidiIsolation? } — the text + recoverable errors
//!   mf2_format_parts  — the structured parts + errors
//!   segment           — { text, kind, locale? } — grapheme / word / sentence / line segments
//!   transliterate     — { text, id } — a CLDR transform (or predefined operation)
//!   convert_unit      — { value, from, to } — exact unit conversion
//!   unit_quantity     — { unit } — the CLDR unit quantity
//!
//!   rhoella-wasi --version | --help

use std::collections::HashMap;
use std::io::{self, BufRead, Write};
use std::path::PathBuf;

use rhoella::{Bundle, FluentError, Mf2BidiIsolation, Mf2Value};
use serde_json::{json, Value};

/// The rhoella core the crate pins (crates/wasi/Cargo.toml).
const CORE_VERSION: &str = "0.3.78";

const OPS: &str = "version, format, mf2_format, mf2_format_parts, segment, transliterate, convert_unit, unit_quantity, cldr_load, cldr_verify, cldr_release, cldr_locales, cldr_reset";

fn usage() -> String {
    format!(
        "rhoella-wasi {version} — the rhoella localization engine for WASI 0.3 (wasm32-wasip3)\n\
         \n\
         Reads one JSON request per line on stdin and writes one JSON response per line on stdout:\n\
         {{\"ok\":true,…}} or {{\"ok\":false,\"error\":\"…\"}}; a request's \"id\" is echoed back.\n\
         \n\
         ops: {OPS}\n\
         \n\
         Run under a WASI 0.3 host, with the sealed rhoella-cldr data directory preopened:\n\
         \x20 wasmtime run --dir /path/to/rhoella-cldr/data::/data rhoella-wasi.wasm\n\
         \n\
         Then send requests, for example:\n\
         \x20 {{\"op\":\"cldr_load\",\"dir\":\"/data\"}}\n\
         \x20 {{\"op\":\"format\",\"source\":\"hi = Hello, {{ $name }}!\",\"id\":\"hi\",\"args\":{{\"name\":\"World\"}}}}\n\
         \x20 {{\"op\":\"mf2_format\",\"source\":\".input {{$n :number}}\\n{{{{$n}}}} items\",\"params\":{{\"n\":3}},\"locale\":\"en\"}}\n\
         \x20 {{\"op\":\"segment\",\"text\":\"Hello 👋\",\"kind\":\"grapheme\"}}\n\
         \x20 {{\"op\":\"transliterate\",\"text\":\"Привет\",\"id\":\"Cyrillic-Latin\"}}\n\
         \x20 {{\"op\":\"convert_unit\",\"value\":\"10\",\"from\":\"kilometer\",\"to\":\"mile\"}}\n",
        version = env!("CARGO_PKG_VERSION"),
    )
}

fn error(message: impl Into<String>) -> Value {
    let message: String = message.into();
    json!({ "ok": false, "error": message })
}

fn err_text(error: FluentError) -> String {
    error.to_string()
}

fn string_arg<'a>(request: &'a Value, key: &str) -> Result<&'a str, String> {
    request
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing string field {key:?}"))
}

/// A loose scalar argument (string, number or boolean) as text — string
/// variables and unit values in the core are decimal strings.
fn value_arg(request: &Value, key: &str) -> Result<String, String> {
    match request.get(key) {
        Some(Value::String(text)) => Ok(text.clone()),
        Some(Value::Number(number)) => Ok(number.to_string()),
        Some(Value::Bool(flag)) => Ok(flag.to_string()),
        Some(_) | None => Err(format!(
            "missing or unsupported field {key:?} (string, number or boolean)"
        )),
    }
}

fn locale_arg(request: &Value) -> Result<Option<String>, String> {
    match request.get("locale") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(locale)) => Ok(Some(locale.clone())),
        _ => Err("\"locale\" must be a string or null".to_string()),
    }
}

fn flags_arg(request: &Value, key: &str) -> Result<bool, String> {
    match request.get(key) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(flag)) => Ok(*flag),
        _ => Err(format!("\"{key}\" must be a boolean")),
    }
}

// The Fluent surface: parse FTL resource(s) into a Bundle, format one
// message (or attribute) with string variables; the bundle's
// construction errors ride along like the wasm leg's WasmBundle.
fn format_fluent(request: &Value) -> Result<Value, String> {
    let mut resources: Vec<String> = Vec::new();
    if let Some(source) = request.get("source").and_then(Value::as_str) {
        resources.push(source.to_string());
    }
    if let Some(list) = request.get("resources") {
        let items = list
            .as_array()
            .ok_or_else(|| "\"resources\" must be an array of FTL strings".to_string())?;
        for item in items {
            let text = item
                .as_str()
                .ok_or_else(|| "\"resources\" must be an array of FTL strings".to_string())?;
            resources.push(text.to_string());
        }
    }
    if resources.is_empty() {
        return Err("missing \"source\" (an FTL string) or \"resources\" (an array of FTL strings)".into());
    }
    let id = string_arg(request, "id")?;
    let attribute = match request.get("attribute") {
        None | Some(Value::Null) => None,
        Some(Value::String(name)) => Some(name.as_str()),
        _ => return Err("\"attribute\" must be a string or null".to_string()),
    };
    let locale = locale_arg(request)?;
    let isolating = flags_arg(request, "isolating")?;
    let mut args: Vec<(String, String)> = Vec::new();
    if let Some(map) = request.get("args") {
        let object = map
            .as_object()
            .ok_or_else(|| "\"args\" must be an object".to_string())?;
        for (key, value) in object {
            let text = match value {
                Value::String(text) => text.clone(),
                Value::Number(number) => number.to_string(),
                Value::Bool(flag) => flag.to_string(),
                Value::Null => continue,
                _ => {
                    return Err(format!(
                        "args.{key} must be a string, number or boolean (the Fluent string-variable contract)"
                    ))
                }
            };
            args.push((key.clone(), text));
        }
    }
    let mut bundle = Bundle::new();
    if let Some(locale) = &locale {
        bundle.set_locale(locale.clone());
    }
    if isolating {
        bundle.set_isolating(true);
    }
    for source in &resources {
        bundle.add_resource(source).map_err(err_text)?;
    }
    let arg_refs: Vec<(&str, &str)> = args
        .iter()
        .map(|(key, value)| (key.as_str(), value.as_str()))
        .collect();
    let value = bundle
        .format_with_args(id, &arg_refs, attribute)
        .map_err(err_text)?;
    let errors: Vec<Value> = bundle
        .errors()
        .iter()
        .map(|entry| json!({ "type": entry.error_type, "description": entry.desc }))
        .collect();
    Ok(json!({
        "value": value,
        "errors": errors,
        "locale": locale.unwrap_or_else(|| "en-US".to_string()),
    }))
}

fn mf2_params(request: &Value) -> Result<HashMap<String, Mf2Value>, String> {
    let mut params = HashMap::new();
    let Some(Value::Object(object)) = request.get("params") else {
        if request.get("params").is_none_or(Value::is_null) {
            return Ok(params);
        }
        return Err("\"params\" must be an object".to_string());
    };
    for (key, value) in object {
        let converted = match value {
            Value::String(text) => Mf2Value::Text(text.clone()),
            Value::Number(number) => Mf2Value::Number(
                number
                    .as_f64()
                    .ok_or_else(|| format!("params.{key} is not a representable number"))?,
            ),
            Value::Bool(flag) => Mf2Value::Bool(*flag),
            Value::Null => continue,
            _ => {
                return Err(format!(
                    "params.{key} must be a string, number or boolean"
                ))
            }
        };
        params.insert(key.clone(), converted);
    }
    Ok(params)
}

fn mf2_issues(issues: &[rhoella::Mf2Issue]) -> Vec<Value> {
    issues
        .iter()
        .map(|issue| json!({ "type": issue.kind, "message": issue.message }))
        .collect()
}

fn mf2_common(request: &Value) -> Result<(String, HashMap<String, Mf2Value>, String, Mf2BidiIsolation), String> {
    let source = string_arg(request, "source")?;
    let params = mf2_params(request)?;
    let locale = locale_arg(request)?.unwrap_or_else(|| "en-US".to_string());
    let isolation = match request.get("bidiIsolation").and_then(Value::as_str) {
        Some("none") => Mf2BidiIsolation::None,
        _ => Mf2BidiIsolation::Default,
    };
    Ok((source.to_string(), params, locale, isolation))
}

fn mf2_format(request: &Value, parts: bool) -> Result<Value, String> {
    let (source, params, locale, isolation) = mf2_common(request)?;
    if parts {
        let formatted =
            rhoella::mf2_format_parts(&source, &params, &locale, isolation).map_err(err_text)?;
        Ok(json!({
            "parts": formatted.parts,
            "errors": mf2_issues(&formatted.errors),
        }))
    } else {
        let formatted =
            rhoella::mf2_format_with(&source, &params, &locale, isolation).map_err(err_text)?;
        Ok(json!({
            "text": formatted.text,
            "errors": mf2_issues(&formatted.errors),
        }))
    }
}

fn cldr_load(request: &Value) -> Result<Value, String> {
    let dir = match request.get("dir") {
        None | Some(Value::Null) => "/data".to_string(),
        Some(Value::String(dir)) => dir.clone(),
        _ => return Err("\"dir\" must be a string".to_string()),
    };
    rhoella::cldr_data::set_data_dir(Some(PathBuf::from(&dir)));
    // The manifest must be readable through the preopen; the release()
    // and locales() reads below are the first checksum-verified reads.
    let release = rhoella::cldr_data::release().map_err(err_text)?;
    let locales = rhoella::cldr_data::locales().map_err(err_text)?;
    let verify = flags_arg(request, "verify")?;
    if verify {
        rhoella::cldr_data::verify().map_err(err_text)?;
    }
    Ok(json!({
        "dir": dir,
        "release": release,
        "locales": locales.len(),
        "verified": verify,
    }))
}

fn handle(request: &Value) -> Result<Value, String> {
    if !request.is_object() {
        return Err("a request is a JSON object with an \"op\" string".into());
    }
    let op = match request.get("op").and_then(Value::as_str) {
        Some(op) => op,
        None => return Err("missing string field \"op\"".into()),
    };
    match op {
        "version" => Ok(json!({
            "name": "rhoella-wasi",
            "version": env!("CARGO_PKG_VERSION"),
            "core": CORE_VERSION,
            "arch": std::env::consts::ARCH,
            // std reports no OS name on wasm32-wasip3; the artifact is WASI.
            "os": if std::env::consts::OS.is_empty() { "wasi" } else { std::env::consts::OS },
        })),
        "cldr_load" => cldr_load(request),
        "cldr_verify" => rhoella::cldr_data::verify()
            .map(|verified| json!({ "verified": verified }))
            .map_err(err_text),
        "cldr_release" => rhoella::cldr_data::release()
            .map(|release| json!({ "release": release }))
            .map_err(err_text),
        "cldr_locales" => rhoella::cldr_data::locales()
            .map(|locales| json!({ "locales": locales }))
            .map_err(err_text),
        "cldr_reset" => {
            rhoella::cldr_data::set_data_dir(None);
            Ok(json!({}))
        }
        "format" => format_fluent(request),
        "mf2_format" => mf2_format(request, false),
        "mf2_format_parts" => mf2_format(request, true),
        "segment" => {
            let text = string_arg(request, "text")?;
            let kind = string_arg(request, "kind")?;
            let locale = locale_arg(request)?;
            rhoella::segment(text, kind, locale.as_deref())
                .map(|segments| json!({ "segments": segments }))
                .map_err(err_text)
        }
        "transliterate" => {
            let text = string_arg(request, "text")?;
            let id = string_arg(request, "id")?;
            rhoella::transliterate(text, id)
                .map(|text| json!({ "text": text }))
                .map_err(err_text)
        }
        "convert_unit" => {
            let value = value_arg(request, "value")?;
            let from = string_arg(request, "from")?;
            let to = string_arg(request, "to")?;
            rhoella::convert_unit(&value, from, to)
                .map(|value| json!({ "value": value }))
                .map_err(err_text)
        }
        "unit_quantity" => {
            let unit = string_arg(request, "unit")?;
            rhoella::unit_quantity(unit)
                .map(|quantity| json!({ "quantity": quantity }))
                .map_err(err_text)
        }
        other => Err(format!("unknown op {other:?} (ops: {OPS})")),
    }
}

/// One request → one response object (the `ok` flag around `handle`).
fn respond(request: &Value) -> Value {
    match handle(request) {
        Ok(fields) => {
            let mut response = json!({ "ok": true });
            if let (Some(response), Some(fields)) = (response.as_object_mut(), fields.as_object())
            {
                for (key, value) in fields {
                    response.insert(key.clone(), value.clone());
                }
            }
            response
        }
        Err(message) => error(message),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().skip(1).any(|a| a == "--help" || a == "-h") {
        print!("{}", usage());
        return;
    }
    if args.iter().skip(1).any(|a| a == "--version" || a == "-V") {
        println!("rhoella-wasi {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    // An optional positional argument names a CLDR data directory to load
    // before the first request (the same as an initial cldr_load op).
    if let Some(dir) = args.get(1) {
        let load = json!({ "op": "cldr_load", "dir": dir });
        let response = respond(&load);
        if response.get("ok").and_then(Value::as_bool) != Some(true) {
            eprintln!("rhoella-wasi: {}", response);
        }
    }
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = stdout.lock();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(err) => {
                let _ = writeln!(out, "{}", error(format!("cannot read stdin: {err}")));
                let _ = out.flush();
                break;
            }
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(request) => {
                let mut response = respond(&request);
                if let Some(id) = request.get("id") {
                    if let Some(object) = response.as_object_mut() {
                        object.insert("id".to_string(), id.clone());
                    }
                }
                response
            }
            Err(err) => error(format!("invalid JSON request: {err}")),
        };
        if writeln!(out, "{response}").is_err() {
            break;
        }
        if out.flush().is_err() {
            break;
        }
    }
}
