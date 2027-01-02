// The WebAssembly benchmark board (rhoella-ts#140, part of
// rhoella/rhoella#504): the rhoella/wasm core (crates/wasm, nodejs
// target) against the JS engines, on the shared 8-message corpus the
// four-way board measures (rhoella-rs/benches/fourway):
// @fluent/bundle (fluent.js) and intl-messageformat (ICU MessageFormat
// 1 — only on the rows both syntaxes express).
//
//   wasm-pack build crates/wasm --target nodejs   # builds crates/wasm/pkg
//   npm install
//   node bench/wasm-board.mjs [--out-dir DIR]
//
// Writes wasm-board.md and wasm-board.json (to DIR, default the repo
// root) and prints the markdown. The method is the four-way harness's:
// an identical-output precheck across the engines before any timing,
// then per row min-of-rounds wall time over rotating batches
// (process.hrtime.bigint), warm-up first.
//
// Note on the wasm Fluent API: WasmBundle.format takes a string
// variable map, so the plural-select row passes `count: "7"` (a
// string) — a numeric selector resolves its CLDR plural category for
// the bundle locale through the attached sealed package. The script
// attaches the `plural-rules.json` artifact from the repo's sealed
// CLDR fixture (`fixtures/cldr`) through the wasm data seam
// (`set_cldr_manifest` + `add_cldr_artifact`) at startup, before any
// timing — the package read is setup, like the four-way Rust runner's
// CLDR fixture load.

import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, arch, platform, release, type } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { FluentBundle, FluentResource } from '@fluent/bundle'
import IntlMessageFormat from 'intl-messageformat'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

// --- the built wasm core (the node target `crates/wasm/test.cjs` loads)

const wasmEntry = join(root, 'crates/wasm/pkg/rhoella_wasm.js')
if (!existsSync(wasmEntry)) {
  console.error(
    `missing ${wasmEntry}\nbuild the wasm crate first:\n  wasm-pack build crates/wasm --target nodejs`,
  )
  process.exit(1)
}
const wasm = require(wasmEntry)

// --- the shared corpus (kept in sync with rhoella-rs benches/fourway)

const SMALL_SOURCE = `
greeting = Hello, { $who }!
farewell = Goodbye, { $who }.
signed-off = Version { $version } signed off.
.term = A term
-term = A term
uses-term = { -term } in text
uses-term-param = { -term(param: "x") } in text
pick = { $count ->
    [one] One item
   *[other] { $count } items
}
`

const FLUENT_ARGS = { who: 'rhoella', version: '1.5', count: 7 }
// WasmBundle.format takes a string map; `count` is the string "7" —
// a numeric selector resolves the "other" CLDR plural category from
// the attached plural-rules.json, rendering `7 items` — the same
// output as the JS engines' numeric count.
const WASM_ARGS = { who: 'rhoella', version: '1.5', count: '7' }

// --- engine adapters

// The shared corpus is the four-way board's verbatim (rhoella-rs
// benches/fourway): its column-0 `.term = A term` line is recorded as
// junk by the strict rhoella parser (the Rust runner's bundle records
// it the same way) and accepted by fluent.js as an attribute; the
// measured messages parse cleanly in every engine, and the
// identical-output precheck below holds them to account.
function wasmBundle(source) {
  const bundle = new wasm.WasmBundle('en-US')
  bundle.add_resource(source)
  return bundle
}

function wasmFormat(bundle, id, args = WASM_ARGS) {
  const output = bundle.format(id, null, args)
  if (output === null || output === undefined) {
    throw new Error(`rhoella/wasm has no value for ${id}`)
  }
  return output
}

function fluentBundle(source) {
  const bundle = new FluentBundle('en-US', { useIsolating: false })
  const errors = bundle.addResource(new FluentResource(source))
  if (errors.length > 0) {
    throw new Error(`fluent.js rejected the source: ${errors[0]}`)
  }
  return bundle
}

// The shared corpus defines `-term = A term`, so the term rows resolve
// cleanly; the errors array is still passed (fluent.js throws on a
// resolution error unless one is given) and stays empty.
function fluentFormat(bundle, id, errors = []) {
  return bundle.formatPattern(bundle.getMessage(id).value, FLUENT_ARGS, errors)
}

// The ICU MessageFormat 1 equivalents (intl-messageformat implements
// MF1, not Fluent: only the rows expressible in both syntaxes).
const MF1 = {
  greeting: new IntlMessageFormat('Hello, {who}!', 'en-US'),
  pick: new IntlMessageFormat(
    '{count, plural, one {One item} other {{count} items}}',
    'en-US',
  ),
}
const MF1_ARGS = { who: 'rhoella', count: 7 }

// --- measurement (the four-way harness method)

const nowNs = () => process.hrtime.bigint()

function measureRow(row, label, iters, rounds, entries) {
  for (const entry of entries) {
    for (let i = 0; i < Math.min(iters, 200); i++) entry.run()
  }
  const n = entries.length
  const best = new Array(n).fill(Infinity)
  for (let round = 0; round < rounds; round++) {
    for (let k = 0; k < n; k++) {
      const index = (k + round) % n
      const entry = entries[index]
      const start = nowNs()
      for (let i = 0; i < iters; i++) entry.run()
      const ns = Number(nowNs() - start) / iters
      if (ns < best[index]) best[index] = ns
    }
  }
  const results = {}
  for (let i = 0; i < n; i++) {
    results[entries[i].engine] = {
      engine: entries[i].engine,
      ns: best[i],
      output: entries[i].output,
    }
  }
  return { row, label, results }
}

// --- versions

function packageVersion(name) {
  let dir = dirname(require.resolve(name))
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'package.json')
    if (existsSync(candidate)) {
      const pkg = JSON.parse(readFileSync(candidate, 'utf8'))
      if (pkg.name === name) return pkg.version
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error(`cannot determine the version of ${name}`)
}

function wasmVersions() {
  const cargo = readFileSync(join(root, 'crates/wasm/Cargo.toml'), 'utf8')
  const core = /^rhoella\s*=\s*"=([^"]+)"/m.exec(cargo)?.[1] ?? 'unknown'
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  return { core, package: pkg.version }
}

// --- board

function parseOutDir(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--out-dir' && i + 1 < argv.length) return resolve(argv[i + 1])
    if (arg.startsWith('--out-dir=')) return resolve(arg.slice('--out-dir='.length))
  }
  return root
}

const ENGINES = ['rhoella-wasm', 'fluent-js', 'intl-messageformat']
const ENGINE_LABELS = {
  'rhoella-wasm': 'rhoella/wasm',
  'fluent-js': 'fluent.js',
  'intl-messageformat': 'intl-messageformat',
}

function fmtNs(ns) {
  if (ns >= 1_000_000) return `${(ns / 1_000_000).toFixed(2)} ms`
  if (ns >= 1_000) {
    const us = ns / 1_000
    return us >= 100 ? `${Math.round(us)} µs` : `${us.toFixed(2)} µs`
  }
  return `${Math.round(ns)} ns`
}

function renderMarkdown(board) {
  const lines = []
  lines.push('# rhoella/wasm benchmark board')
  lines.push('')
  lines.push('| | |')
  lines.push('|---|---|')
  lines.push(
    `| rhoella/wasm core | rhoella ${board.versions.rhoellaWasmCore} (npm package rhoella ${board.versions.rhoellaPackage}, wasm-bindgen nodejs target) |`,
  )
  lines.push(`| Node | ${board.versions.node} |`)
  lines.push(`| @fluent/bundle | ${board.versions['@fluent/bundle']} |`)
  lines.push(`| intl-messageformat | ${board.versions['intl-messageformat']} |`)
  lines.push(`| host | ${board.host.cpu}, ${board.host.os} |`)
  lines.push('')
  lines.push(
    'Min-of-rounds wall time per operation over rotating batches (process.hrtime.bigint), warm-up first; every row is the shared 8-message corpus the four-way board measures (rhoella-rs benches/fourway).',
  )
  lines.push('')
  const header = ENGINES.map((engine) => {
    if (engine === 'rhoella-wasm') return 'rhoella/wasm'
    if (engine === 'fluent-js') return 'fluent.js (@fluent/bundle)'
    return engine
  })
  lines.push(`| Row | ${header.join(' | ')} |`)
  lines.push(`|---|${ENGINES.map(() => '---:').join('|')}|`)
  for (const entry of board.rows) {
    const byEngine = entry.results
    const base = byEngine['rhoella-wasm']?.ns
    const cells = ENGINES.map((engine) => {
      const result = byEngine[engine]
      if (result === undefined) return '—'
      let cell = fmtNs(result.ns)
      if (engine !== 'rhoella-wasm' && base !== undefined) {
        cell += ` (${(result.ns / base).toFixed(2)}×)`
      }
      return cell
    })
    lines.push(`| ${entry.label} | ${cells.join(' | ')} |`)
  }
  lines.push('')
  lines.push(
    "x× = that engine's time / rhoella/wasm's time (below 1.00 is faster than rhoella/wasm); — = row not applicable",
  )
  lines.push(
    `identical-output precheck: all ${board.rows.length} rows agree across ` +
      `${board.engines.length} engines (${board.engines.join(', ')})`,
  )
  lines.push('')
  return lines.join('\n')
}

function main() {
  const outDir = parseOutDir(process.argv.slice(2))

  // The sealed CLDR package seam: the numeric plural select resolves
  // its category from plural-rules.json (checksum-verified against the
  // manifest seal). Setup only — attached before any timing.
  const cldrDir = join(root, 'fixtures/cldr')
  wasm.set_cldr_manifest(readFileSync(join(cldrDir, 'manifest.json'), 'utf8'))
  wasm.add_cldr_artifact(
    'plural-rules.json',
    readFileSync(join(cldrDir, 'plural-rules.json'), 'utf8'),
  )

  const wasmBundleSmall = wasmBundle(SMALL_SOURCE)
  const fluentBundleSmall = fluentBundle(SMALL_SOURCE)

  // Row specs: outputs are produced before any timing and compared
  // across the engines of each row.
  const specs = []

  specs.push({
    row: 'parse_bundle_small',
    label: 'parse → bundle — 8 messages (282 B)',
    iters: 300,
    rounds: 15,
    entries: [
      {
        engine: 'rhoella-wasm',
        output: (() => {
          const b = wasmBundle(SMALL_SOURCE)
          const out = wasmFormat(b, 'greeting')
          b.free()
          return out
        })(),
        run() {
          const b = wasmBundle(SMALL_SOURCE)
          b.has_message('greeting')
          b.free()
        },
      },
      {
        engine: 'fluent-js',
        output: fluentFormat(fluentBundle(SMALL_SOURCE), 'greeting'),
        run() {
          const bundle = fluentBundle(SMALL_SOURCE)
          bundle.getMessage('greeting')
        },
      },
    ],
  })

  for (const [row, label, id] of [
    ['format_variables', 'format — variables: Hello, { $who }!', 'greeting'],
    ['format_select', 'format — plural select', 'pick'],
  ]) {
    const fluentPattern = fluentBundleSmall.getMessage(id).value
    const fluentErrors = []
    const entries = [
      {
        engine: 'rhoella-wasm',
        output: wasmFormat(wasmBundleSmall, id),
        run() {
          wasmBundleSmall.format(id, null, WASM_ARGS)
        },
      },
      {
        engine: 'fluent-js',
        output: fluentFormat(fluentBundleSmall, id),
        run() {
          fluentBundleSmall.formatPattern(fluentPattern, FLUENT_ARGS, fluentErrors)
          fluentErrors.length = 0
        },
      },
    ]
    if (id === 'greeting') {
      entries.push({
        engine: 'intl-messageformat',
        output: MF1.greeting.format(MF1_ARGS),
        run() {
          MF1.greeting.format(MF1_ARGS)
        },
      })
    }
    if (id === 'pick') {
      entries.push({
        engine: 'intl-messageformat',
        output: MF1.pick.format(MF1_ARGS),
        run() {
          MF1.pick.format(MF1_ARGS)
        },
      })
    }
    specs.push({ row, label, iters: 10000, rounds: 15, entries })
  }

  // Cold start: build the wasm bundle / the fluent.js bundle / the
  // intl-messageformat formatter and render one message.
  specs.push({
    row: 'cold_start',
    label: 'cold start — parse the file + format one message',
    iters: 300,
    rounds: 15,
    entries: [
      {
        engine: 'rhoella-wasm',
        output: (() => {
          const b = wasmBundle(SMALL_SOURCE)
          const out = wasmFormat(b, 'greeting')
          b.free()
          return out
        })(),
        run() {
          const b = wasmBundle(SMALL_SOURCE)
          wasmFormat(b, 'greeting')
          b.free()
        },
      },
      {
        engine: 'fluent-js',
        output: fluentFormat(fluentBundle(SMALL_SOURCE), 'greeting'),
        run() {
          const b = fluentBundle(SMALL_SOURCE)
          fluentFormat(b, 'greeting')
        },
      },
      {
        engine: 'intl-messageformat',
        output: MF1.greeting.format(MF1_ARGS),
        run() {
          const formatter = new IntlMessageFormat('Hello, {who}!', 'en-US')
          formatter.format(MF1_ARGS)
        },
      },
    ],
  })

  // Identical-output precheck across the engines before any timing.
  const mismatches = []
  for (const spec of specs) {
    if (spec.entries.length < 2) {
      mismatches.push(`${spec.row}: fewer than two engines`)
      continue
    }
    const outputs = new Map(spec.entries.map((entry) => [entry.engine, entry.output]))
    const uniq = new Set(outputs.values())
    if (uniq.size !== 1) mismatches.push(`${spec.row}: ${JSON.stringify(Object.fromEntries(outputs))}`)
  }
  if (mismatches.length > 0) {
    for (const line of mismatches) console.error(`identical-output check FAILED — ${line}`)
    process.exit(1)
  }

  const rows = specs.map((spec) =>
    measureRow(spec.row, spec.label, spec.iters, spec.rounds, spec.entries),
  )
  wasmBundleSmall.free()

  const { core: rhoellaWasmCore, package: rhoellaPackage } = wasmVersions()
  const board = {
    runner: 'wasm-board',
    generated: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    engines: ENGINES,
    versions: {
      rhoellaWasmCore,
      rhoellaPackage,
      node: process.version,
      '@fluent/bundle': packageVersion('@fluent/bundle'),
      'intl-messageformat': packageVersion('intl-messageformat'),
    },
    host: {
      cpu: cpus()[0]?.model ?? 'unknown',
      os: `${type()} ${release()} ${arch()}`,
    },
    rows,
  }

  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'wasm-board.json'), JSON.stringify(board, null, 2) + '\n')
  const markdown = renderMarkdown(board)
  writeFileSync(join(outDir, 'wasm-board.md'), markdown)
  process.stdout.write(markdown)
}

main()
