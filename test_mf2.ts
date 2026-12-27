/**
 * MessageFormat 2 — the full specification (rhoella/rhoella#269, #405):
 * the oracle cases from the Ruby reference (fixtures/mf2-oracle.json,
 * version 2) — the formatted string, the emitted errors in order, the
 * structured parts, the data-model errors and the syntax errors — must
 * be reproduced exactly.
 *
 *   node --experimental-strip-types --import tsx test_mf2.ts
 */
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  mf2Format,
  mf2FormatParts,
  Mf2DataModelError,
  Mf2SyntaxError,
  type Mf2Issue,
} from "./src/index.js";
import { useNodeCldrData } from "./src/node.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
useNodeCldrData(path.join(ROOT, "fixtures", "cldr"));

interface Mf2Case {
  name: string;
  source: string;
  params: Record<string, unknown>;
  locale: string;
  bidi_isolation?: string;
  want?: string;
  errors?: string[];
  parts?: Record<string, unknown>[];
  error?: string;
  error_type?: string;
}

const oracle = JSON.parse(readFileSync("fixtures/mf2-oracle.json", "utf8")) as {
  version: number;
  cldr_release: string;
  cases: Mf2Case[];
};
assert.strictEqual(oracle.version, 2, "the version-2 oracle");

let checked = 0;
for (const c of oracle.cases) {
  const isolation = c.bidi_isolation === "default" ? "default" : "none";
  if (c.error === "syntax") {
    assert.throws(
      () => mf2Format(c.source, c.params, c.locale, { bidiIsolation: isolation }),
      Mf2SyntaxError,
      `${c.name}: expected a syntax error`,
    );
  } else if (c.error === "data-model") {
    let raised: unknown = null;
    try {
      mf2Format(c.source, c.params, c.locale, { bidiIsolation: isolation });
    } catch (err) {
      raised = err;
    }
    assert.ok(raised instanceof Mf2DataModelError, `${c.name}: expected a data-model error`);
    assert.strictEqual((raised as Mf2DataModelError).type, c.error_type, c.name);
  } else {
    const errors: Mf2Issue[] = [];
    const got = mf2Format(c.source, c.params, c.locale, { bidiIsolation: isolation, errors });
    assert.strictEqual(got, c.want, c.name);
    assert.deepStrictEqual(
      errors.map((e) => e.type),
      c.errors ?? [],
      `${c.name} errors`,
    );
    if (c.parts !== undefined) {
      const partErrors: Mf2Issue[] = [];
      const parts = mf2FormatParts(c.source, c.params, c.locale, { bidiIsolation: isolation, errors: partErrors });
      assert.deepStrictEqual(parts, c.parts, `${c.name} parts`);
      assert.deepStrictEqual(
        partErrors.map((e) => e.type),
        c.errors ?? [],
        `${c.name} part errors`,
      );
    }
  }
  checked += 1;
}
assert.strictEqual(checked, oracle.cases.length);
console.log(`typescript mf2 oracle: ${checked} cases match the ruby reference`);
