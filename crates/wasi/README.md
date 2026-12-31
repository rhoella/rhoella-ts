# rhoella-wasi

The rhoella Rust core built for **WASI 0.3** (`wasm32-wasip3`): a
WebAssembly component for server and edge hosts (rhoella/rhoella-ts#121).
A line-delimited JSON request/response server over stdin/stdout — one
JSON request per line, one JSON response per line — covering Fluent
formatting, MessageFormat 2 (text and parts), Unicode segmentation,
CLDR transliteration and unit conversion, and the sealed CLDR package
over a WASI-preopened directory.

```sh
rustup target add wasm32-wasip3
cargo build --release --manifest-path crates/wasi/Cargo.toml --target wasm32-wasip3
wasmtime run --dir /path/to/rhoella-cldr/data::/data \
  target/wasm32-wasip3/release/rhoella-wasi.wasm
```

```json
{"op":"cldr_load","dir":"/data"}
{"op":"format","source":"hi = Hello, { $name }!","id":"hi","args":{"name":"World"}}
{"op":"mf2_format","source":"hello {$place}","params":{"place":"world"},"bidiIsolation":"none"}
```

`--version` / `--help` print the artifact version and the op list. The
full protocol, op table and limits are in `docs/wasi.md`; the CI smoke
is `scripts/wasi-smoke.mjs` under wasmtime v52.
