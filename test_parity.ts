/**
 * Parity test: reproduces the reference vectors exactly.
 * Run from the repository root: npm test (see runtimes/typescript/package.json)
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { Bundle, FluentError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

// The cldr-* vectors render SPELLOUT/ORDINAL/LIST through the default
// registry: the sealed data package must be attached first (the test
// fixture copy — rhoella-cldr v0.1.0 bytes — until the package is cut).
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

const DEFAULT_RESOURCE = "testsuite/semantics/resources/core.ftl";

// Per-case resource (default: core.ftl), mirroring tools/gen_vectors.rb.
const RESOURCES: Record<string, string> = {
  "unknown-message": "testsuite/semantics/resources/core.ftl",
  "cycle-a": "testsuite/semantics/resources/cycle.ftl",
  "cycle-b": "testsuite/semantics/resources/cycle.ftl",
  "self-cycle": "testsuite/semantics/resources/features.ftl",
  "select-without-default": "testsuite/semantics/resources/select-no-default.ftl",
  "term-param": "testsuite/semantics/resources/features.ftl",
  "msg-attr-ref": "testsuite/semantics/resources/features.ftl",
  "term-attr-ref": "testsuite/semantics/resources/features.ftl",
  "attr-selector": "testsuite/semantics/resources/features.ftl",
  "missing-attr-ref": "testsuite/semantics/resources/features.ftl",
  "func-unknown": "testsuite/semantics/resources/features.ftl",
  "func-missing-var": "testsuite/semantics/resources/features.ftl",
  "func-number": "testsuite/semantics/resources/features.ftl",
  "func-number-fraction": "testsuite/semantics/resources/features.ftl",
  "func-number-grouping": "testsuite/semantics/resources/features.ftl",
  "select-plural-one": "testsuite/semantics/resources/features.ftl",
  "select-plural-other": "testsuite/semantics/resources/features.ftl",
  "select-plural-decimal": "testsuite/semantics/resources/features.ftl",
  "select-plural-exact": "testsuite/semantics/resources/features.ftl",
  "null-value-direct": "testsuite/semantics/resources/features.ftl",
  "unicode-U-escape": "testsuite/semantics/resources/features.ftl",
  "unicode-u-escape": "testsuite/semantics/resources/features.ftl",
  "term-shadow": "testsuite/semantics/resources/features.ftl",
  "attr-args-placeable": "testsuite/semantics/resources/features.ftl",
  "nested-placeable": "testsuite/semantics/resources/features.ftl",
  "literal-string-selector": "testsuite/semantics/resources/features.ftl",
  "literal-number-selector": "testsuite/semantics/resources/features.ftl",
  "null-value-ref": "testsuite/semantics/resources/features.ftl",
  "attr-self-ref": "testsuite/semantics/resources/features.ftl",
  "deep-chain": "testsuite/semantics/resources/depth.ftl",
  "cldr-clause": "testsuite/semantics/resources/cldr.ftl",
  "cldr-clause-ja": "testsuite/semantics/resources/cldr.ftl",
  "cldr-clause-zh": "testsuite/semantics/resources/cldr.ftl",
  "cldr-clause-big": "testsuite/semantics/resources/cldr.ftl",
  "cldr-clause-negative": "testsuite/semantics/resources/cldr.ftl",
  "cldr-annex": "testsuite/semantics/resources/cldr.ftl",
  "cldr-annex-de": "testsuite/semantics/resources/cldr.ftl",
  "cldr-annex-ja": "testsuite/semantics/resources/cldr.ftl",
  "cldr-annex-hundred": "testsuite/semantics/resources/cldr.ftl",
  "cldr-refs": "testsuite/semantics/resources/cldr.ftl",
  "cldr-refs-or": "testsuite/semantics/resources/cldr.ftl",
  "cldr-refs-ja": "testsuite/semantics/resources/cldr.ftl",
  "cldr-refs-zh": "testsuite/semantics/resources/cldr.ftl",
  "cldr-refs-single": "testsuite/semantics/resources/cldr.ftl",
  "cldr-refs-unknown-locale": "testsuite/semantics/resources/cldr.ftl",
  "cldr-spellout-fallback": "testsuite/semantics/resources/cldr.ftl",
  "cldr-ordinal-fallback": "testsuite/semantics/resources/cldr.ftl",
};

// Explicit skip class (the behavior runners' law: skipped vectors are
// documented, never silent): the rhoella/rhoella#21 registry-wave
// vectors — the plural-category SELECTORS (a numeric selector falling
// back to the CLDR category). NUMBER is registered (the func-number
// vectors run), the null-value ruling landed (the null vectors run),
// and select-plural-exact runs on exact matching; the three
// category-matching selectors wait for that wave. The ids pin the
// vectors — a v0.1.x change to their expectations fails loudly here.
const PENDING_WAVE_VECTORS = new Set([
  "select-plural-one",
  "select-plural-other",
  "select-plural-decimal",
]);

function run(resource: string, caseId: string, expected: any): void {
  const bundle = new Bundle();
  let got: any;
  try {
    bundle.addResource(fs.readFileSync(path.join(ROOT, resource), "utf-8"));
    got = {
      message: expected.message,
      vars: expected.vars,
      expected: bundle.format(expected.message, expected.vars),
    };
  } catch (err) {
    if (!(err instanceof FluentError)) throw err;
    got = { message: expected.message, vars: expected.vars, error: err.constructor.name };
  }
  assert.deepStrictEqual(got, expected, caseId);
}

import assert from "node:assert";

function upstreamConformance(): void {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, "testsuite", "manifest.json"), "utf-8"));
  for (const [name, entry] of Object.entries<any>(manifest)) {
    const bundle = new Bundle();
    let ours = "accept";
    try {
      bundle.addResource(
        fs.readFileSync(path.join(ROOT, "testsuite", "upstream", "fixtures", name), "utf-8"));
    } catch (err) {
      if (err instanceof FluentError) ours = "reject";
      else throw err;
    }
    assert.strictEqual(ours, entry.rhoella, `${name}: classification drift`);
  }
  console.log(`rhoella typescript upstream conformance: ${Object.keys(manifest).length} fixtures match`);
}

let total = 0;
let skipped = 0;
for (const name of ["core", "errors"]) {
  const spec = JSON.parse(
    fs.readFileSync(path.join(ROOT, "testsuite", "semantics", "expected", `${name}.json`), "utf-8"),
  );
  for (const [caseId, expected] of Object.entries(spec)) {
    if (PENDING_WAVE_VECTORS.has(caseId)) {
      skipped += 1;
      continue;
    }
    const resource = RESOURCES[caseId] ?? DEFAULT_RESOURCE;
    run(resource, caseId, expected);
    total += 1;
  }
}
console.log(
  `rhoella typescript parity: ${total} cases green, ` +
  `${skipped} skipped (rhoella/rhoella#21 registry wave pending)`);
upstreamConformance();
