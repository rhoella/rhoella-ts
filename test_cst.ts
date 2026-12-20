/**
 * The CST / streaming oracle (rhoella/rhoella#271): the concrete syntax
 * tree of the 39 upstream parser fixtures (spans, ids, attribute spans),
 * the chunked streaming runs and the span-carrying diagnostics — the
 * Ruby reference oracle in fixtures/cst-oracle.json.
 *
 *   node --experimental-strip-types --import tsx test_cst.ts
 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { cstDiagnostics, cstParse, cstPrint, CstStream } from "./src/index.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");

interface OracleCase {
  name: string;
  source: string;
  entries: unknown[];
  chunks?: string[];
  counts?: number[];
  finish?: number;
  want?: unknown[];
}

const oracle = JSON.parse(readFileSync(path.join(ROOT, "fixtures", "cst-oracle.json"), "utf8")) as {
  fixtures: OracleCase[];
  stream: OracleCase[];
  diagnostics: OracleCase[];
};

let checked = 0;
for (const c of oracle.fixtures) {
  const entries = cstParse(c.source);
  assert.deepStrictEqual(entries, c.entries, `${c.name}: entries`);
  let pos = 0;
  for (const entry of entries) {
    assert.strictEqual(entry.span[0], pos, `${c.name}: gap before ${entry.kind}`);
    pos = entry.span[1];
  }
  assert.strictEqual(pos, Array.from(c.source).length, `${c.name}: tail`);
  const printed = cstPrint(entries);
  assert.strictEqual(printed, c.source, `${c.name}: print round-trip`);
  assert.deepStrictEqual(cstParse(printed), entries, `${c.name}: reparse`);
  checked += 1;
}

let checkedStream = 0;
for (const c of oracle.stream) {
  const stream = new CstStream();
  const emitted: unknown[] = [];
  (c.chunks as string[]).forEach((chunk, i) => {
    const newly = stream.feed(chunk);
    assert.strictEqual(newly.length, (c.counts as number[])[i], `${c.name}: chunk ${i}`);
    emitted.push(...newly);
  });
  const tail = stream.finish();
  assert.strictEqual(tail.length, c.finish, `${c.name}: finish`);
  emitted.push(...tail);
  assert.deepStrictEqual(emitted, cstParse(c.source as string), `${c.name}: streamed entries`);
  checkedStream += 1;
}

let checkedDiag = 0;
for (const c of oracle.diagnostics) {
  assert.deepStrictEqual(cstDiagnostics(c.source), c.want, `${c.name}: diagnostics`);
  checkedDiag += 1;
}

assert.ok(checked >= 39);
console.log(
  `typescript cst: ${checked} fixtures, ${checkedStream} stream cases, ${checkedDiag} diagnostics match`,
);
