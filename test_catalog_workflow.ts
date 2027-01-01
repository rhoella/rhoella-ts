/**
 * The localization workflow toolkit (rhoella/rhoella#495, #497):
 * qaCatalog (compare a translation catalog with its source),
 * diffCatalog (changes between two catalog versions) and pseudoLocalize
 * (the 52-letter accent map) — ported from the Ruby reference
 * (reference/ruby/rhoella/catalog.rb).
 *
 * Replays the oracle generated from the reference
 * (tools/workflow_oracle.rb → fixtures/catalog-workflow-oracle.json:
 * 14 qa + 6 diff + 5 pseudo cases), plus the contract pins of the
 * finding/change codes, the record shapes, the ordering, and the
 * no-data law (qa without a target locale needs no package; a target
 * locale reads the sealed plural rules and raises CldrError without
 * it).
 *
 *   node --experimental-strip-types --import tsx test_catalog_workflow.ts
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { strict as assert } from "node:assert";
import {
  CldrError,
  clearCldrData,
  diffCatalog,
  pseudoLocalize,
  qaCatalog,
  useCldrData,
} from "./src/index.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const attach = () =>
  useCldrData((artifact) => readFileSync(path.join(ROOT, "fixtures", "cldr", artifact), "utf-8"));

interface Finding {
  code: string;
  entry: string | null;
  attribute: string | null;
  detail: string;
  side: string | null;
}

interface Change {
  code: string;
  entry: string | null;
  attribute: string | null;
  detail: string;
}

const rawOracle = readFileSync(path.join(ROOT, "fixtures", "catalog-workflow-oracle.json"));
const oracle = JSON.parse(rawOracle.toString("utf-8")) as {
  generator: string;
  cldr_release: string;
  note: string;
  qa: Array<{
    name: string;
    source_locale: string;
    target_locale: string;
    source: string;
    target: string;
    findings: Finding[];
  }>;
  diff: Array<{ name: string; old: string; new: string; changes: Change[] }>;
  pseudo: Array<{ input: string; output: string }>;
};

// The oracle fixture is the published artifact: 14 qa + 6 diff + 5
// pseudo cases, sha256 779eba36….
assert.equal(
  createHash("sha256").update(rawOracle).digest("hex"),
  "779eba367fc4109555d4fa82b03661b7000666a4671b2ee14ea483b91db02209",
  "fixtures/catalog-workflow-oracle.json digest",
);
assert.equal(oracle.cldr_release, "49.1.0");
assert.equal(oracle.qa.length, 14);
assert.equal(oracle.diff.length, 6);
assert.equal(oracle.pseudo.length, 5);

attach();

// ---- the oracle replay ------------------------------------------------------

let replayed = 0;
for (const c of oracle.qa) {
  const got = qaCatalog(c.source, c.target, c.source_locale, c.target_locale);
  assert.deepStrictEqual(got, c.findings, `qa ${c.name}`);
  for (const f of got) {
    assert.deepStrictEqual(Object.keys(f).sort(), ["attribute", "code", "detail", "entry", "side"]);
  }
  replayed += 1;
}
for (const c of oracle.diff) {
  const got = diffCatalog(c.old, c.new);
  assert.deepStrictEqual(got, c.changes, `diff ${c.name}`);
  for (const ch of got) {
    assert.deepStrictEqual(Object.keys(ch).sort(), ["attribute", "code", "detail", "entry"]);
  }
  replayed += 1;
}
for (const c of oracle.pseudo) {
  assert.equal(pseudoLocalize(c.input), c.output, `pseudo ${JSON.stringify(c.input)}`);
  replayed += 1;
}
assert.equal(replayed, 25);

// ---- hand-checked contract cases -------------------------------------------

// Pseudo-localization: the 52-letter accent map, other code points unchanged.
assert.equal(pseudoLocalize("Hello, world!"), "Ĥéļļó, ŵóŕļď!");
assert.equal(pseudoLocalize("$name"), "$ñáḿé");
assert.equal(pseudoLocalize("¡Hola, señor! 日本語 😀"), "¡Ĥóļá, śéñóŕ! 日本語 😀");
assert.equal(pseudoLocalize("ABC xyz 123"), "ÁɃÇ ẋýź 123");
assert.equal(pseudoLocalize(""), "");

// QA — the finding codes and their deterministic order.
const SRC = "greet = Hello { $name }\ngoodbye = Bye\n-items = { NUMBER($count) ->\n    [one] One\n   *[other] Many\n}\n";
const TGT = "greet = Bonjour { $who }\nitems = { NUMBER($count) ->\n   *[other] Beaucoup\n}\n";
assert.deepStrictEqual(qaCatalog(SRC, TGT, "en", "en"), [
  { code: "missing-variable", entry: "greet", attribute: null, detail: "name", side: null },
  { code: "extra-variable", entry: "greet", attribute: null, detail: "who", side: null },
  { code: "missing-message", entry: "goodbye", attribute: null, detail: "", side: null },
  { code: "missing-message", entry: "-items", attribute: null, detail: "", side: null },
  { code: "extra-message", entry: "items", attribute: null, detail: "", side: null },
  { code: "missing-plural-arm", entry: "items", attribute: null, detail: "one", side: null },
]);
// A clean translation has no findings; an identical value is flagged.
assert.deepStrictEqual(qaCatalog("a = Same\n", "a = Same\n", "en", "en"), [
  { code: "identical-to-source", entry: "a", attribute: null, detail: "", side: null },
]);
// Terms are never flagged identical-to-source.
assert.deepStrictEqual(qaCatalog("-brand = Acme\nuse = { -brand }\n", "-brand = Acme\nuse = { -brand }\n", "en", "en"), [
  { code: "identical-to-source", entry: "use", attribute: null, detail: "", side: null },
]);

// Diff — the change codes and their deterministic order.
assert.deepStrictEqual(diffCatalog("a = One\nb = Two\n", "a = One { $x }\nc = Three\n"), [
  { code: "changed-value", entry: "a", attribute: null, detail: "" },
  { code: "variable-added", entry: "a", attribute: null, detail: "x" },
  { code: "removed", entry: "b", attribute: null, detail: "" },
  { code: "added", entry: "c", attribute: null, detail: "" },
]);
assert.deepStrictEqual(diffCatalog("a = One\n", "a = One\n"), []);

// ---- the no-data law --------------------------------------------------------

// qa without a target locale (and diff / pseudo) needs no package.
clearCldrData();
assert.deepStrictEqual(qaCatalog("a = One\n", "a = Un\n", null, null), []);
assert.deepStrictEqual(diffCatalog("a = One\n", "a = Two\n"), [
  { code: "changed-value", entry: "a", attribute: null, detail: "" },
]);
assert.equal(pseudoLocalize("a"), "\u00e1");
// A target locale reads the sealed plural rules: CldrError without them.
assert.throws(() => qaCatalog("a = One\n", "a = Un\n", "en", "en"), CldrError);

// A fresh source restores the plural-arm check.
attach();
assert.deepStrictEqual(
  qaCatalog(
    "items = { NUMBER($count) ->\n    [one] One\n   *[other] Many\n}\n",
    "items = { NUMBER($count) ->\n   *[other] Beaucoup\n}\n",
    "en",
    "en",
  ),
  [
    { code: "missing-plural-arm", entry: "items", attribute: null, detail: "one", side: null },
  ],
);

console.log(
  `catalog workflow oracle: ${replayed} cases (14 qa + 6 diff + 5 pseudo) match the reference; ` +
    `finding/change codes, ordering and the no-data law hold`,
);
