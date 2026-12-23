/**
 * The Context architecture (owner ruling 2026-12-23): global read-only
 * content is shared by identity (the Data layer); context information —
 * state compiled FROM the data — sits in its own layer (the Context
 * layer) and dies with the data it was compiled from.
 *
 * Run from the repository root:
 *   node --experimental-strip-types --import tsx test_context_architecture.ts
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import { Cldr, spellout } from "./src/index.js";
import { useCldrData } from "./src/cldr.js";
import { Data } from "./src/data.js";
import { Context } from "./src/context.js";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const FIXTURES = path.join(ROOT, "fixtures", "cldr");
// The pure core (no native CLDR surface): the Data layer is the pure
// readers' store.
const attach = () => useCldrData((rel: string) => fs.readFileSync(path.join(FIXTURES, rel), "utf-8"));

// 1. The read-only data layer is shared by identity: the manifest, a
//    loaded artifact and a derived locale index are the same object on
//    every call, and everything in it is frozen.
attach();
assert.strictEqual(spellout(3, { locale: "ja" }), "三");
const manifest = Cldr.manifest();
assert.strictEqual(Cldr.manifest(), manifest, "manifest identity across calls");
assert.ok(Object.isFrozen(manifest), "the manifest is frozen");
const pluralRules = Data.artifacts.get("rbnf/ja.json");
assert.ok(pluralRules !== undefined, "a loaded artifact is in the shared store");
assert.ok(Object.isFrozen(pluralRules), "the loaded artifact is frozen");
assert.strictEqual(Data.artifacts.get("rbnf/ja.json"), pluralRules, "artifact identity");
const locales = Cldr.rbnfLocales();
assert.strictEqual(Cldr.rbnfLocales(), locales, "derived index identity across calls");
assert.ok(Object.isFrozen(locales), "the derived index is frozen");

// 2. The compiled state lives in the Context layer, never in Data:
//    spellout() compiled the ja group into Context.groups, and the
//    shared store holds only read-only content.
assert.ok(Context.groups.size > 0, "compiled groups are in the Context layer");
assert.ok(!("groups" in Data), "the Data layer carries no compiled state");

// 3. A source change drops BOTH layers: the compiled state must not
//    survive the data it was compiled from, and the next read re-verifies
//    the seals.
attach();
assert.strictEqual(Context.groups.size, 0, "compiled state is cleared with the data");
assert.strictEqual(Data.artifacts.size, 0, "the artifact store is cleared");
assert.strictEqual(spellout(3, { locale: "ja" }), "三");
assert.ok(Context.groups.size > 0);
assert.ok(Data.artifacts.size > 0);
console.log("context architecture: 15 checks passed");
