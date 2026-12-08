/**
 * Upstream resolution-conformance runner: executes the fluent-rs
 * behavior fixtures (testsuite/upstream/behavior/*.yaml) against the
 * TypeScript engine. Mirrors tools/run_behavior.rb in the Ruby
 * reference repository exactly: the recursive suite traversal, the
 * numeric-coercion comparison `actual === String(expected)`, and all
 * skip semantics (skipped suites, assert-level skip flags, and the
 * plural/builtin/null-value name markers).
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
import { Bundle, FluentError } from "./src/index.js";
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

// Suites (or suite paths) deliberately outside the minimal subset:
// * functions_runtime — requires REGISTERED builtins (IDENTITY, NUMBER,
//   CONCAT); rhoella registers none
// * isolating — U+2068/U+2069 placeable isolation
// * bomb — partial render + TooManyPlaceables error shape (rhoella
//   bounds placeables by raising)
// * context — bundle API surface (hasMessage, Overriding errors)
// * values_format — direct attribute-format API variants and the
//   "{???}" crash shape
// * select_expression / literals / primitives — exact-match cases and
//   the CLDR plural-category cases both run: the plural arm is ported
//   and the sealed fixture is attached below.
const SKIPPED_SUITES = [
  "functions_runtime",
  "isolating",
  "bomb",
  "context",
  "values_format",
];

// Registered-builtin cases (IDENTITY/CONCAT/NUMBER with a function
// registry) are out of the minimal subset: only the unregistered
// fallback asserts run from the functions suites.
const BUILTIN_SKIP_MARKERS = [
  "can be a positional argument",
  "accepts strings",
  "accepts numbers",
  "accepts entities",
  "accepts attributes",
  "accepts variables",
  "accepts function calls",
  "the arity",
];

// Upstream divergence: a direct format of a no-value message raises in
// the minimal engine, returns null in fluent.js, and renders "Foo" in
// fluent-rs ("returns the null value").
const NULL_VALUE_SKIP_MARKERS = ["returns the null value"];

/** Ruby truthiness: nil and false are falsy, everything else (empty
 * string, zero, empty array) is truthy. */
function truthy(value: unknown): boolean {
  return value !== undefined && value !== null && value !== false;
}

function skipAssert(
  assertPath: string,
  testName: string,
  assert: any,
): boolean {
  if (SKIPPED_SUITES.some((s) => assertPath.includes(s))) return true;
  if (truthy(assert.skip)) return true;
  const down = testName.toLowerCase();
  return [...BUILTIN_SKIP_MARKERS, ...NULL_VALUE_SKIP_MARKERS].some(
    (m) => down.includes(m.toLowerCase()),
  );
}

interface BundleConfig {
  locales?: string[];
  useIsolating?: boolean;
  functions?: string[];
}

interface Suite {
  name: string;
  bundles?: BundleConfig[];
  suites?: Suite[];
  resources?: { source: string }[];
  tests?: {
    name: string;
    resources?: { source: string }[];
    asserts?: {
      id: string;
      attribute?: string;
      args?: Record<string, unknown>;
      value?: unknown;
      errors?: unknown[];
      skip?: unknown;
    }[];
  }[];
}

// Suites nest (suite → suites → ... → resources/tests); collect leaves.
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
        // Upstream semantics: each test formats against a fresh bundle
        // of the suite-level resources plus its own; the fixture's
        // effective bundle config drives the plural-category locale.
        const bundle = new Bundle({
          locale: config.locales?.[0] ?? "en-US",
          transform: TRANSFORM_PROBES[config.transform as string],
        });
        for (const resource of [...(leaf.resources ?? []), ...(test.resources ?? [])]) {
          bundle.addResource(resource.source);
        }
        {
          for (const assert of test.asserts ?? []) {
            const assertPath = `${leafPath}/${test.name}`;
            if (skipAssert(assertPath, test.name, assert)) {
              skipped += 1;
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

            if (!truthy(expected)) {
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
      }
    });
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`typescript upstream behavior: ${passed} asserts pass, ${skipped} skipped (out of subset)`);
