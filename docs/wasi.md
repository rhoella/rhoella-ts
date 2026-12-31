# `rhoella-wasi` — the WASI 0.3 component (wasm32-wasip3)

The rhoella Rust core also builds for **WASI 0.3** (`wasm32-wasip3`,
rhoella/rhoella-ts#121): a self-contained WebAssembly **component** for
server and edge hosts that speak WASI, the companion of the browser
wasm-bindgen build (`crates/wasm`, the `rhoella/wasm` export). Rust
1.100+ carries the target and emits the component directly (no linker
adapter step); [wasmtime](https://wasmtime.dev) v52 runs it.

The artifact is a **line-delimited JSON** request/response server over
stdin/stdout: one JSON request per line, one JSON response per line
(`{"ok":true,…}` or `{"ok":false,"error":"…"}`; a request's `id` is
echoed back). It is thin over the same `rhoella` core crate the other
legs pin (`=0.3.78`), so the outputs are the core's.

## Build and run

```sh
rustup target add wasm32-wasip3
cargo build --release --manifest-path crates/wasi/Cargo.toml --target wasm32-wasip3
# crates/wasi/target/wasm32-wasip3/release/rhoella-wasi.wasm

# the sealed rhoella-cldr data directory preopened at /data:
wasmtime run --dir /path/to/rhoella-cldr/data::/data rhoella-wasi.wasm
```

Then send one request per line, for example:

```
{"op":"cldr_load","dir":"/data"}
{"op":"format","source":"hi = Hello, { $name }!","id":"hi","args":{"name":"World"}}
{"op":"mf2_format","source":"hello {$place}","params":{"place":"world"},"locale":"en-US","bidiIsolation":"none"}
{"op":"segment","text":"Hello 👋","kind":"grapheme"}
{"op":"transliterate","text":"Привет","id":"Cyrillic-Latin"}
{"op":"convert_unit","value":"1","from":"kilometer","to":"meter"}
```

`rhoella-wasi --version` and `--help` print the artifact version and the
op list. A positional argument names a data directory to load before
the first request (the same as an initial `cldr_load`).

## Request ops

| op | request fields | response fields |
|---|---|---|
| `version` | — | `name`, `version`, `core`, `arch`, `os` |
| `cldr_load` | `dir` (default `/data`), `verify` (bool, default false) | `dir`, `release`, `locales` (count), `verified` |
| `cldr_verify` | — | `verified` — every artifact in the loaded package is read, seal-checked and parsed |
| `cldr_release` | — | `release` (e.g. `"49.1.0"`) |
| `cldr_locales` | — | `locales` (array) |
| `cldr_reset` | — | detaches the loaded package |
| `format` | `source` or `resources` (FTL), `id`, `args` (object of string/number/bool), `attribute`?, `locale`? (default `en-US`), `isolating`? | `value` (string or null), `errors` (the bundle's construction-error records `{type, description}`), `locale` |
| `mf2_format` | `source`, `params`? (object of string/number/bool), `locale`? (default `en-US`), `bidiIsolation`? (`default` — the Default Bidi Strategy — or `none`) | `text`, `errors` (`[{type, message}]` in emission order) |
| `mf2_format_parts` | same as `mf2_format` | `parts` (the specification's part objects), `errors` |
| `segment` | `text`, `kind` (`grapheme` / `word` / `sentence` / `line` + the reference's aliases), `locale`? | `segments` (the substrings between the boundary offsets) |
| `transliterate` | `text`, `id` (a CLDR transform id or predefined operation) | `text` |
| `convert_unit` | `value` (string/number), `from`, `to` (CLDR unit ids) | `value` (exact decimal string) |
| `unit_quantity` | `unit` | `quantity` (string or null) |

Errors are `{"ok":false,"error":"…"}`: a core `FluentError` in its
Display form (`CldrError: …`, `Resolution(…)`), an unknown op, a
malformed JSON line or a missing field. A malformed line does not stop
the server — the next line is served normally.

## Data: the sealed package over a preopened directory

`cldr_load` points the core at a directory (a WASI preopen, `/data`
above) holding a sealed `rhoella-cldr` package: `manifest.json` plus the
JSON artifacts. On a WASI host there is no browser text seam: the core
reads each artifact through `std::fs` from the preopened directory and
**verifies every read against the manifest's SHA-256 seal** — a
tampered artifact fails loudly (`checksum mismatch`), a missing one
names the path. `cldr_verify` runs the full seal check over every
artifact the manifest lists (the wasm leg's `verify`). The baked `.bin`
binaries of the full package are not read on wasm32 (`root.json` and
the JSON artifacts are the source); a **subset package** built by
`scripts/build-cldr-subset.mjs` works unchanged.

Without `cldr_load` the Fluent/MF2 engine still formats messages that do
not need CLDR data; the locale surfaces raise the core's `CldrError`.

## Scope and limits

- The component exposes the Fluent, MessageFormat 2, segmentation,
  transliteration and unit-conversion surfaces above plus the package
  loader — not the full 179-surface `cldr_data` API (the browser wasm
  leg carries that). More ops can be added in `crates/wasi/src/main.rs`.
- `format` passes Fluent variables as strings (`args` numbers/booleans
  are stringified), the core's `format_with_args` contract.
- The MF2 ops format messages only (no host-function registry, no `.match`
  test functions beyond the core defaults); `mf2_format_parts` returns
  the core's part objects as JSON.
- One process, sequential requests (no concurrency inside the component;
  hosts scale with several instances).
- The artifact is not published to a registry: CI builds it and uploads
  `rhoella-wasi` (the `.wasm`) on every run; `scripts/wasi-smoke.mjs`
  is the smoke (a subset built from `fixtures/cldr`, preopened at
  `/data`, driven under wasmtime v52).
