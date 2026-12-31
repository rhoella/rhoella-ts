// The native addon smoke (rhoella-ts#108): run from a scratch consumer
// directory where the packed rhoella tarball and (for the native lane)
// the matching rhoella-<platform> tarball are installed. Verifies the
// installed package resolves the native binding from the platform
// package, produces byte-identical CLDR/Fluent outputs to the pure
// TypeScript lane, and — when the platform package is absent — falls
// back to the pure lane LOUDLY (one warning) with collation raising a
// clear error.
//
//   node smoke-napi.mjs --compare --cldr <fixtures/cldr>   # native vs pure, both asserted
//   node smoke-napi.mjs --fallback --cldr <fixtures/cldr>  # pure lane only (no platform package)
//   node smoke-napi.mjs --emit --expect native|pure        # internal: one lane, JSON on stdout
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const WARNING = "falling back to the pure TypeScript readers";

function hostPlatformKey() {
  const { platform, arch } = process;
  if (platform === "linux") {
    const report = typeof process.report?.getReport === "function" ? process.report.getReport() : null;
    const musl = !report?.header?.glibcVersionRuntime;
    if (arch === "x64" || arch === "arm64") return `linux-${arch}-${musl ? "musl" : "gnu"}`;
    return null;
  }
  if (platform === "darwin") return arch === "x64" || arch === "arm64" ? `darwin-${arch}` : null;
  if (platform === "win32") return arch === "x64" || arch === "arm64" ? `win32-${arch}-msvc` : null;
  return null;
}

function battery() {
  const { Bundle, pluralCategory, spellout, ordinal, list, calendarSymbols, datePattern, currencySymbol, unitName, unitPattern, collationCompare, collationSortKey } =
    rhoellaModule();
  const outputs = {
    plural_one_en: pluralCategory(1, "en"),
    plural_few_ru: pluralCategory(2, "ru"),
    plural_other_ja: pluralCategory(0, "ja"),
    spellout_ja: spellout(42, { locale: "ja" }),
    ordinal_en: ordinal(1),
    list_en: list(["ISO", "IEC", "ITU"]),
    calendar_keys: Object.keys(calendarSymbols("en")).sort(),
    date_pattern_fr: datePattern("fr", "date", "long"),
    currency_symbol_fr: currencySymbol("USD", "fr"),
    unit_name_de: unitName("length-kilometer", "de"),
    unit_pattern_de: unitPattern("length-kilometer", 3, "de"),
    bundle_format: new Bundle().addResource("greeting = Hello, { $name }!").format("greeting", { name: "World" }),
  };
  let collation = null;
  let collationError = null;
  try {
    const ab = collationCompare("a", "b", "en");
    const ba = collationCompare("b", "a", "en");
    const aa = collationCompare("a", "a", "en");
    const sv = collationCompare("\u00e4", "z", "sv");
    const key = collationSortKey("a", "en").toString("hex");
    assert.strictEqual(ab, -1, "collationCompare(a, b, en) === -1");
    assert.strictEqual(ba, 1, "collationCompare(b, a, en) === 1");
    assert.strictEqual(aa, 0, "collationCompare(a, a, en) === 0");
    assert.ok(sv > 0, "collationCompare(ä, z, sv) > 0 (the sv tailoring sorts ä after z)");
    assert.ok(key.length > 0, "collationSortKey(a, en) is a non-empty key");
    collation = { ab, ba, aa, sv, key_bytes: key.length / 2 };
  } catch (error) {
    collationError = error instanceof Error ? error.message : String(error);
  }
  return { outputs, collation, collationError };
}

let cachedModule = null;
function rhoellaModule() {
  return cachedModule;
}

async function emit(expect) {
  const cldrIndex = process.argv.indexOf("--cldr");
  const cldr = cldrIndex >= 0 ? process.argv[cldrIndex + 1] : process.env.RHOELLA_CLDR_DATA;
  const nodeModule = await import("rhoella/node");
  const indexModule = await import("rhoella");
  cachedModule = indexModule;
  nodeModule.useNodeCldrData(cldr);
  const status = nodeModule.napiStatus();
  const key = hostPlatformKey();
  const { outputs, collation, collationError } = battery();

  if (expect === "native") {
    assert.strictEqual(status.available, true, `native addon must be available: ${JSON.stringify(status)}`);
    assert.strictEqual(status.platform, key, "the loader detected the host platform");
    assert.strictEqual(status.package, `rhoella-${key}`, "the loader resolved the platform package");
    assert.ok(status.path && status.path.includes(`rhoella-${key}`), `the binding loads from the platform package: ${status.path}`);
    assert.strictEqual(collationError, null, `native collation works: ${collationError}`);
    assert.ok(collation && collation.key_bytes > 0);
  } else {
    assert.strictEqual(status.available, false, "the pure lane must report the native addon unavailable");
    assert.ok(status.error, "the unavailable status carries the reason");
    assert.ok(collationError, "collation raises without the native addon");
    assert.match(collationError, /native core|RHOELLA_NAPI_DISABLE/, `the collation error is loud: ${collationError}`);
  }
  process.stdout.write(JSON.stringify({ expect, status, outputs, collation, collationError }, null, 2) + "\n");
}

function runChild(expect, extraEnv, cldr) {
  const args = [fileURLToPath(import.meta.url), "--emit", "--expect", expect, "--cldr", cldr];
  const result = spawnSync(process.execPath, args, {
    cwd: process.cwd(),
    env: { ...process.env, RHOELLA_NAPI_DISABLE: "", ...extraEnv },
    encoding: "utf8",
  });
  return result;
}

function main() {
  const args = process.argv.slice(2);
  const cldrIndex = args.indexOf("--cldr");
  const cldr = cldrIndex >= 0 ? args[cldrIndex + 1] : process.env.RHOELLA_CLDR_DATA;
  if (!cldr) {
    console.error("smoke-napi: pass --cldr <dir> or set RHOELLA_CLDR_DATA");
    process.exit(2);
  }
  const mode = args.includes("--compare") ? "compare" : args.includes("--fallback") ? "fallback" : args.includes("--emit") ? "emit" : "compare";
  if (mode === "emit") {
    const expectIndex = args.indexOf("--expect");
    const expect = expectIndex >= 0 ? args[expectIndex + 1] : process.env.RHOELLA_NAPI_DISABLE ? "pure" : "native";
    emit(expect).catch((error) => {
      console.error(error);
      process.exit(1);
    });
    return;
  }
  const key = hostPlatformKey();
  assert.ok(key, `the host ${process.platform}/${process.arch} is in the native matrix`);

  if (mode === "fallback") {
    // No platform package installed and nothing disabled: the addon is
    // absent, the loader falls back to the pure readers with a warning.
    const child = runChild("pure", { RHOELLA_NAPI_DISABLE: "" }, cldr);
    assert.strictEqual(child.status, 0, `pure child failed:\n${child.stderr}`);
    assert.match(child.stderr, new RegExp(WARNING), `the fallback is loud on stderr: ${child.stderr}`);
    const payload = JSON.parse(child.stdout);
    assert.strictEqual(payload.expect, "pure");
    assert.strictEqual(payload.status.available, false);
    assert.ok(payload.outputs.plural_one_en === "one");
    assert.strictEqual(payload.outputs.spellout_ja, "\u56db\u5341\u4e8c");
    assert.strictEqual(payload.outputs.date_pattern_fr, "d MMMM y");
    assert.strictEqual(payload.collation, null);
    assert.ok(payload.collationError, "collation raises in the pure lane");
    console.log(
      `napi smoke (fallback): rhoella-${key} absent — pure TypeScript lane served, loud warning on stderr, collation refused loudly`,
    );
    return;
  }

  // compare: the native lane (platform package installed) vs the pure lane.
  const native = runChild("native", { RHOELLA_NAPI_DISABLE: "" }, cldr);
  assert.strictEqual(native.status, 0, `native child failed:\n${native.stderr}`);
  assert.ok(!native.stderr.includes(WARNING), `the native lane must not warn a fallback: ${native.stderr}`);
  const nativePayload = JSON.parse(native.stdout);
  assert.strictEqual(nativePayload.status.available, true);
  assert.strictEqual(nativePayload.status.package, `rhoella-${key}`);
  assert.ok(nativePayload.collation, "native collation is present");

  const pure = runChild("pure", { RHOELLA_NAPI_DISABLE: "1" }, cldr);
  assert.strictEqual(pure.status, 0, `pure child failed:\n${pure.stderr}`);
  assert.match(pure.stderr, new RegExp(WARNING), `the disabled fallback is loud on stderr: ${pure.stderr}`);
  const purePayload = JSON.parse(pure.stdout);
  assert.strictEqual(purePayload.status.available, false);

  assert.deepStrictEqual(
    nativePayload.outputs,
    purePayload.outputs,
    "the native CLDR/Fluent outputs are byte-identical to the pure TypeScript lane",
  );
  console.log(
    `napi smoke (compare): rhoella-${key} loaded from ${nativePayload.status.path}; ` +
      `${Object.keys(nativePayload.outputs).length} CLDR/Fluent outputs byte-identical to the pure lane; ` +
      `pure lane warns its fallback; collation ${nativePayload.collation.key_bytes}-byte key ok`,
  );
}

main();
