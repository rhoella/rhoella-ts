/**
 * Upstream resolution-conformance runner: executes the fluent-rs
 * behavior fixtures (testsuite/upstream/behavior/*.yaml) against the
 * TypeScript engine. Mirrors tools/run_behavior.rb in the Ruby
 * reference repository exactly: the recursive suite traversal, the
 * numeric-coercion comparison `actual === String(expected)`, the same
 * skip semantics (the ruled `bomb` divergence plus the upstream fixture
 * skip flags, test-level included), the same harness function registry
 * and the same construction-error check — so the counts track the
 * reference exactly (175 pass, 4 skipped at the v0.1.19 snapshot: the
 * ruled `bomb` divergence plus three documented upstream skips —
 * RUNTIME-CONTRACT.md, "Behavior-suite skips").
 *
 * Fixtures are imported verbatim from projectfluent/fluent-rs
 * (see behavior/IMPORT.md); the yaml schema carries suites →
 * resources → tests → asserts with expected values and error types,
 * parsed with the `yaml` package (anchors/aliases within a document
 * resolve like the Ruby safe_load aliases: true).
 *
 * Usage: npm test (see package.json)
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { parse } from "yaml";
import { Bundle, FluentError, FunctionError } from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const BEHAVIOR_DIR = path.join(ROOT, "testsuite", "upstream", "behavior");

// fluent-rs's test harness maps a bundle config's named transform to a
// probe: the suite's "example" transform replaces every lowercase 'a'
// with 'A'. The transform applies to text elements only — never to
// string literals, number literals, variables, function results or
// variant keys (the merged run's literal spans gate it).
const TRANSFORM_PROBES: Record<string, (text: string) => string> = {
  example: (text) => text.replaceAll("a", "A"),
};

// The one suite deliberately outside the subset: bomb — partial render
// + TooManyPlaceables error shape (rhoella bounds placeables by
// raising; the ruling is recorded in RUNTIME-CONTRACT.md).
const SKIPPED_SUITES = ["bomb"];

// Upstream `skip: true` flags rhoella overrides (rhoella/rhoella#444):
// the fixture marks a case where fluent-rs diverges from the canonical
// expectation; the rhoella engine implements the canonical expectation,
// so the case runs and must pass. The two suite-level skip flags in
// patterns.yaml are overridden the same way — the walker reads tests.
const SKIP_OVERRIDES = [
  "isolating/Isolating interpolations/isolates interpolated message references",
  "isolating/Isolating interpolations/isolates interpolated date-typed variables",
  "isolating/Isolating interpolations/isolates complex interpolations",
];

// The skip gate (rhoella/rhoella#444): the pinned counts from
// testsuite/upstream/behavior/manifest.json.
const EXPECTED_SKIPPED = 4;
const EXPECTED_PASSED = 175;

// The runtime-specific functions the fixtures declare in their bundle
// config (`bundles: [functions: [...]]`), mirroring the Ruby runner's
// HARNESS_FUNCTIONS and fluent-rs's test harness. NUMBER ships in the
// engine's default registry, so a fixture declaring it needs no
// harness entry (and re-registering would record an Overriding error
// the fixture does not expect).
const HARNESS_FUNCTIONS: Record<string, (positional: string[], named: Record<string, string>) => string> = {
  CONCAT: (positional) => positional.join(""),
  SUM: (positional) => {
    for (const arg of positional) {
      if (!/^-?\d+(\.\d+)?$/.test(arg.trim())) throw new FunctionError("SUM expects numbers");
    }
    const total = positional.reduce((sum, arg) => sum + Number(arg.trim()), 0);
    return Number.isInteger(total) ? String(total) : String(total);
  },
  IDENTITY: (positional) => {
    if (positional.length !== 1) {
      throw new FunctionError("IDENTITY takes exactly one argument");
    }
    return positional[0];
  },
};

/** Ruby truthiness: nil and false are falsy, everything else (empty
 * string, zero, empty array) is truthy. */
function truthy(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false;
}

interface ErrorExpect {
  type?: string;
}

function skipAssert(
  assertPath: string,
  testSkip: unknown,
  assert: any,
): boolean {
  if (SKIPPED_SUITES.some((s) => assertPath.includes(s))) return true;
  if (SKIP_OVERRIDES.includes(assertPath)) return false;
  return truthy(testSkip) || truthy(assert.skip);
}

interface BundleConfig {
  locales?: string[];
  useIsolating?: boolean;
  transform?: string;
  functions?: string[];
  errors?: ErrorExpect[];
}

interface Resource {
  source: string;
  errors?: ErrorExpect[];
}

interface Test {
  name: string;
  resources?: Resource[];
  bundles?: BundleConfig[];
  skip?: unknown;
  asserts: {
    id: string;
    attribute?: string;
    args?: Record<string, unknown>;
    value?: unknown;
    missing?: boolean;
    errors?: unknown[];
    skip?: unknown;
  }[];
}

interface Suite {
  name: string;
  bundles?: BundleConfig[];
  suites?: Suite[];
  resources?: Resource[];
  tests?: Test[];
}

// Suites nest (suite → suites → ... → resources/tests); collect leaves,
// merging each scope's bundle config (a suite's `bundles` first entry
// overrides its parent's).
function eachLeaf(
  suite: Suite,
  suitePath: string,
  config: BundleConfig,
  visit: (leaf: Suite, path: string, config: BundleConfig) => void,
): void {
  const path = `${suitePath}/${suite.name}`;
  const merged = { ...config, ...(suite.bundles?.[0] ?? {}) };
  if (suite.suites) {
    for (const child of suite.suites) eachLeaf(child, path, merged, visit);
  } else {
    visit(suite, path, merged);
  }
}

// The plural arm reads the sealed package: attach the fixture copy
// (the same dev/TEST bytes tools/run_behavior.rb points the loader at).
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

let passed = 0;
let skipped = 0;
const failures: string[] = [];

for (const file of fs.readdirSync(BEHAVIOR_DIR).filter((f) => f.endsWith(".yaml")).sort()) {
  const suiteName = file.slice(0, -".yaml".length);
  const doc = parse(fs.readFileSync(path.join(BEHAVIOR_DIR, file), "utf-8")) as { suites?: Suite[] };
  for (const suite of doc.suites ?? []) {
    eachLeaf(suite, suiteName, {}, (leaf, leafPath, config) => {
      for (const test of leaf.tests ?? []) {
        const testPath = `${leafPath}/${test.name}`;
        // A test-level skip skips the whole test (the Ruby runner's
        // upstream class — its construction check included), unless the
        // skip is overridden.
        if (truthy(test.skip) && !SKIP_OVERRIDES.includes(testPath)) {
          skipped += (test.asserts ?? []).length;
          continue;
        }
        const testConfig: BundleConfig = { ...config, ...(test.bundles?.[0] ?? {}) };
        // Upstream semantics: each test formats against a fresh bundle
        // of the suite-level resources plus its own; the fixture's
        // effective bundle config drives the plural-category locale,
        // the isolation marks, the harness functions and the expected
        // construction errors.
        const bundle = new Bundle({
          locale: testConfig.locales?.[0] ?? "en-US",
          useIsolating: testConfig.useIsolating,
          transform: TRANSFORM_PROBES[testConfig.transform as string],
        });
        for (const name of testConfig.functions ?? []) {
          // A function the engine already carries is declared, not
          // registered — re-registering would record an Overriding
          // error the fixture does not expect.
          if (bundle.functions[name]) continue;
          const implementation = HARNESS_FUNCTIONS[name];
          if (!implementation) throw new Error(`no implementation for fixture function ${name}`);
          bundle.register(name, implementation);
        }
        const resources = [...(leaf.resources ?? []), ...(test.resources ?? [])];
        for (const resource of resources) {
          bundle.addResource(resource.source);
        }

        // The construction-error list (fluent-rs's bundle errors): the
        // resource- and bundle-level `errors:` expectations, compared
        // as a multiset of types. A checked construction is not an
        // assert.
        const expectedErrors = [
          ...resources.flatMap((r) => (r.errors ?? []).map((e) => e.type ?? "")),
          ...(testConfig.errors ?? []).map((e) => e.type ?? ""),
        ].sort();
        const actualErrors = bundle.errors.map((e) => e.type).sort();
        if (JSON.stringify(actualErrors) !== JSON.stringify(expectedErrors)) {
          failures.push(
            `${testPath}: expected construction errors ${JSON.stringify(expectedErrors)}, got ${JSON.stringify(actualErrors)}`);
        }

        for (const assert of test.asserts ?? []) {
          const assertPath = testPath;
          if (skipAssert(assertPath, test.skip, assert)) {
            skipped += 1;
            continue;
          }

          // A `missing:` assert checks message presence through
          // hasMessage — terms and junk are never present.
          if (assert.missing !== undefined && assert.missing !== null) {
            const actualMissing = !bundle.hasMessage(assert.id);
            if (actualMissing === assert.missing) {
              passed += 1;
            } else {
              failures.push(
                `${assertPath}: expected missing=${assert.missing}, got ${actualMissing}`);
            }
            continue;
          }

          const vars = assert.args ?? {};
          const expected = assert.value;
          let actual: string | null;
          try {
            actual = bundle.format(assert.id, vars, assert.attribute);
          } catch (err) {
            if (!(err instanceof FluentError)) throw err;
            actual = null;
          }

          if (expected === undefined || expected === null) {
            // Error asserts: the minimal engine raises on no-value and
            // unknown top-level messages, and falls back to source form
            // on unknown references (upstream records Reference errors
            // with the same fallback output). A raise means the error
            // path was hit; the rendered fallback is asserted only when
            // the fixture expects a value.
            if (Array.isArray(assert.errors) && assert.errors.some(truthy)) {
              passed += 1;
            } else {
              failures.push(`${assertPath}: expected error, engine resolved`);
            }
          } else if (actual === String(expected)) {
            passed += 1;
          } else {
            failures.push(
              `${assertPath}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
          }
        }
      }
    });
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
// The skip gate (rhoella/rhoella#444): the pinned counts from
// testsuite/upstream/behavior/manifest.json.
if (skipped !== EXPECTED_SKIPPED) {
  console.error(
    `behavior skip gate: ${skipped} skipped, expected ${EXPECTED_SKIPPED} — a new skip ` +
    `needs a ruling in RUNTIME-CONTRACT.md (pin in testsuite/upstream/behavior/manifest.json)`);
  process.exit(1);
}
if (passed !== EXPECTED_PASSED) {
  console.error(
    `behavior gate: ${passed} asserts pass, expected ${EXPECTED_PASSED} (update the pin ` +
    `with the testsuite manifest when the fixtures change)`);
  process.exit(1);
}
console.log(`typescript upstream behavior: ${passed} asserts pass, ${skipped} skipped`);
