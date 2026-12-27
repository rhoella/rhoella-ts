# rhoella/wasm — the WebAssembly core

The rhoella localization engine compiled to WebAssembly with wasm-bindgen —
the same Rust core the native binding calls, for browsers and edge runtimes:
Fluent (FTL) bundles and the full MessageFormat 2 specification, plus the
CLDR data seam.

It ships inside the `rhoella` npm package as the `rhoella/wasm` export
(`dist/wasm/` in the tarball, built from `crates/wasm` in
[rhoella/rhoella-ts](https://github.com/rhoella/rhoella-ts) during `prepack`).

## Usage

```js
import init, { WasmBundle, mf2_format } from "rhoella/wasm";

await init(); // fetch the wasm

const bundle = new WasmBundle("en-US");
bundle.add_resource("hello = Hello, { $name }!");
bundle.format("hello", null, { name: "world" }); // "Hello, world!"

mf2_format("hello {$place}", { place: "world" }, "en-US"); // "hello \u2068world\u2069"
```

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
  browser). With the package attached, Fluent's numeric plural select and
  MF2's `:number` format through the CLDR data; reads stay checksum-verified
  against the manifest seal.

## License

BSD-2-Clause.

Source: [rhoella/rhoella-ts](https://github.com/rhoella/rhoella-ts) (`crates/wasm`).
