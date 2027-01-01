/**
 * The wasm CLDR surface parity (rhoella/rhoella-ts#109): the CLDR locale
 * exports of rhoella/wasm — loaded, WebCrypto-verified and registered
 * through rhoella/wasm-cldr's WasmCldrLoader over a sealed locale subset
 * built by scripts/build-cldr-subset.mjs — against the pure-TS reader on
 * the same subset, over the oracle corpora in fixtures/ (plural
 * categories and ranges, lists, display names, subdivisions, numbers,
 * dates, day periods, calendars, time zones, units, currencies,
 * collation goldens and options, locale aliases, likely subtags, parent
 * locales, language matching, measurement, week data, territory /
 * subdivision containment, character fallbacks, grammatical features,
 * emoji annotations, BCP 47, person names, cldr-misc, extensions, RBNF).
 *
 * Also covered: the loader's seal verification (a tampered, truncated or
 * missing artifact throws CldrSealError and never reaches the wasm seam),
 * per-locale laziness (only the resolved artifact is fetched), the
 * unloaded-artifact contract, and the subset builder's sealed output.
 *
 * A locale the subset resolves through the subtag ladder answers with
 * the base locale's artifact, while the oracle's `want` is the full
 * package's own-locale artifact — so for ladder-resolved locales the
 * test asserts wasm == pure reader; for the subset's exact locales it
 * also asserts the oracle expectation.
 *
 * Needs a built wasm module: crates/wasm/pkg (wasm-pack build crates/wasm
 * --target nodejs) or dist/wasm (npm run build:wasm); skips cleanly when
 * neither is built — the CI wasm job builds the node target and runs it.
 *
 *   node --experimental-strip-types --import tsx test_wasm_cldr.ts
 */
import assert from "node:assert";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import * as Rhoella from "./src/index.js";
import {
  CldrSealError,
  CLDR_FAMILIES,
  WasmCldrLoader,
  resolveLocaleKey,
} from "./src/wasm-cldr.js";
// @ts-ignore — a plain ESM script module (scripts/build-cldr-subset.mjs)
import { buildCldrSubset } from "./scripts/build-cldr-subset.mjs";

const ROOT = path.resolve(import.meta.dirname ?? ".");
const FIXTURES = path.join(ROOT, "fixtures", "cldr");
const ORACLE_LOCALES = ["en", "en-US", "de", "fr", "ja", "ru", "ar"];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Wasm = any;

interface Loaded {
  mod: Wasm;
  where: string;
}

async function loadWasmModule(): Promise<Loaded | null> {
  const nodePkg = path.join(ROOT, "crates", "wasm", "pkg", "rhoella_wasm.js");
  if (fs.existsSync(nodePkg)) {
    const require = createRequire(import.meta.url);
    return { mod: require(nodePkg) as Wasm, where: "crates/wasm/pkg (nodejs target)" };
  }
  const webPkg = path.join(ROOT, "dist", "wasm", "rhoella_wasm.js");
  if (fs.existsSync(webPkg)) {
    const mod = (await import(pathToFileURL(webPkg).href)) as Wasm;
    const bytes = fs.readFileSync(path.join(ROOT, "dist", "wasm", "rhoella_wasm_bg.wasm"));
    await mod.default({ module_or_path: bytes });
    return { mod, where: "dist/wasm (web target)" };
  }
  return null;
}

function serveDir(dir: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((request, response) => {
    const urlPath = decodeURIComponent((request.url ?? "/").split("?")[0] ?? "/");
    if (!urlPath.startsWith("/cldr/")) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    const file = path.join(dir, urlPath.slice("/cldr/".length));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    response.setHeader("content-type", "application/json");
    response.end(fs.readFileSync(file));
  });
  // The test reuses one server across phases separated by the long
  // oracle loops (tens of seconds on a quiet host, many minutes on a
  // loaded one); Node's default 5 s keep-alive idle timeout — and any
  // finite value — can expire inside that gap, the server closes the
  // pooled socket, and the next fetch (the restored loader's
  // manifest.json) dies with ECONNRESET. Hold idle sockets open for an
  // hour so the client drops them first; close() ends them explicitly.
  server.keepAliveTimeout = 3_600_000;
  server.headersTimeout = 3_600_001;
  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolvePromise({
        url: `http://127.0.0.1:${address.port}/cldr/`,
        close: () =>
          new Promise<void>((done) => {
            // fetch keeps its sockets alive; end them so close() resolves.
            (server as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

// --------------------------------------------------------------- the wasm
const loaded = await loadWasmModule();
if (loaded === null) {
  console.log("skip: no wasm build (crates/wasm/pkg or dist/wasm) — build with wasm-pack");
  process.exit(0);
}
const { mod, where } = loaded;

// Before any package is attached the CLDR exports are loud: the core
// names the missing data source (the pure-TS reader raises its own
// CldrError naming the install).
assert.throws(
  () => mod.number_format("en"),
  /CldrError.*no CLDR data available/,
  "a CLDR export before any package is attached names the missing data",
);

const oracle = (file: string): any =>
  JSON.parse(fs.readFileSync(path.join(ROOT, "fixtures", file), "utf8"));
const resolvedInSubset = (locale: string): boolean =>
  resolveLocaleKey(locale, ORACLE_LOCALES) !== null;
/** The subset carries the case's exact locale artifact (not a ladder
 * fallback): only then does the oracle's full-package expectation equal
 * the subset's answer. */
const exactInSubset = (locale: string): boolean => ORACLE_LOCALES.includes(locale);

let checks = 0;
function plain(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  return JSON.parse(JSON.stringify(value));
}
/** The wasm result and the pure-TS reader's result must be identical. */
function same(label: string, got: unknown, want: unknown): void {
  assert.deepStrictEqual(plain(got), plain(want), label);
  checks += 1;
}
/** A locale-keyed oracle case over the subset: the wasm export equals
 * the pure reader (the subset's answer), and equals the oracle's
 * full-package expectation when the subset carries the case's exact
 * locale (a ladder-resolved locale answers with the base locale's
 * artifact, which may differ from the full package's own-locale one). */
function caseSame(label: string, locale: string, got: unknown, pure: unknown, want: unknown): void {
  same(`${label} (pure)`, got, pure);
  if (exactInSubset(locale)) same(`${label} (oracle)`, got, want);
}
function sameHex(label: string, got: Uint8Array, wantHex: string): void {
  assert.strictEqual(Buffer.from(got).toString("hex"), wantHex, label);
  checks += 1;
}
/** The core's Display prefix ("CldrError: …") vs the TS error's bare
 * message: strip the kind prefix so the two lanes' error texts compare. */
function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  for (const prefix of ["CldrError: ", "ParseError: ", "FunctionError: ", "ResolutionError: "]) {
    if (text.startsWith(prefix)) return text.slice(prefix.length);
  }
  return text;
}
/** A call that may throw on both lanes: compare the values, or the
 * error texts when both raise. */
function sameCall(label: string, callWasm: () => unknown, callPure: () => unknown): void {
  let got: unknown;
  let gotError: string | null = null;
  try {
    got = callWasm();
  } catch (error) {
    gotError = errorText(error);
  }
  let want: unknown;
  let wantError: string | null = null;
  try {
    want = callPure();
  } catch (error) {
    wantError = errorText(error);
  }
  if (gotError !== null || wantError !== null) {
    assert.strictEqual(gotError, wantError, `${label} (error)`);
  } else {
    same(label, got, want);
    return;
  }
  checks += 1;
}

// ------------------------------------------------- the sealed subset
const sourceManifest = JSON.parse(fs.readFileSync(path.join(FIXTURES, "manifest.json"), "utf8"));
const directoryFamilies = Object.keys(CLDR_FAMILIES).filter(
  (name) => CLDR_FAMILIES[name]!.directory !== null,
);
// The subset carries the root artifacts the family table knows (every
// root artifact the wasm CLDR surface serves — the segmentation rules
// and Unicode properties with the break-DFA tables, the transform
// rules with normalization.json, and the unit-conversion tables
// included) plus the UCA root; root artifacts a later rhoella-cldr
// adds for surfaces the wasm build does not expose yet are outside
// this subset.
const declaredRoots = new Set<string>(["collation/root.json"]);
for (const family of Object.values(CLDR_FAMILIES)) {
  for (const root of family.roots ?? []) declaredRoots.add(root);
}
const rootArtifacts = Object.keys(sourceManifest.artifacts).filter((p: string) =>
  declaredRoots.has(p),
);
const subsetDir = fs.mkdtempSync(path.join(os.tmpdir(), "rhoella-wasm-cldr-"));
const built = buildCldrSubset({
  source: FIXTURES,
  out: subsetDir,
  locales: ORACLE_LOCALES,
  families: directoryFamilies,
  roots: rootArtifacts,
});
assert.strictEqual(built.ok, true, "the subset builder wrote the subset");
const subsetManifest = JSON.parse(fs.readFileSync(path.join(subsetDir, "manifest.json"), "utf8"));
assert.strictEqual(subsetManifest.cldr_release, sourceManifest.cldr_release);
assert.deepStrictEqual(subsetManifest.locales, ORACLE_LOCALES);
assert.strictEqual(subsetManifest.baked, undefined, "a subset carries no baked binaries");
for (const [artifactPath, seal] of Object.entries(
  subsetManifest.artifacts as Record<string, { sha256: string; bytes: number }>,
)) {
  const bytes = fs.readFileSync(path.join(subsetDir, artifactPath));
  assert.strictEqual(bytes.length, seal.bytes, `${artifactPath} bytes`);
  // The subset's artifacts are the source package's bytes, byte for byte.
  assert.ok(
    bytes.equals(fs.readFileSync(path.join(FIXTURES, artifactPath))),
    `${artifactPath} is the source artifact`,
  );
}
checks += 2;

// The pure-TS reader on the same subset (the oracle lane).
Rhoella.useCldrData((artifact: string) => fs.readFileSync(path.join(subsetDir, artifact), "utf8"));

const server = await serveDir(subsetDir);
const loader = await WasmCldrLoader.create({ wasm: mod, baseUrl: server.url });
assert.strictEqual(loader.cldrRelease, sourceManifest.cldr_release);

// Lazy per-locale loading: one locale's family artifact is fetched, and
// nothing else of that family.
const jaUnits = await loader.loadLocale("ja", ["units"]);
assert.deepStrictEqual(jaUnits, ["units/ja.json"]);
assert.strictEqual(loader.has("units/ja.json"), true);
assert.strictEqual(loader.has("units/de.json"), false);
assert.strictEqual(loader.has("plural-rules.json"), false);
checks += 2;

const loadedPaths = await loader.load(ORACLE_LOCALES, Object.keys(CLDR_FAMILIES));
assert.strictEqual(
  loadedPaths.length,
  Object.keys(loader.manifest.artifacts).length,
  "every artifact in the subset manifest is registered",
);
assert.deepStrictEqual(
  [...loadedPaths].sort(),
  Object.keys(loader.manifest.artifacts).sort(),
);
assert.strictEqual(mod.verify(), true, "the wasm core verifies the attached subset's seals");
checks += 2;

// The loader's manifest path helpers agree with the core's ladder.
assert.strictEqual(resolveLocaleKey("en-US", ["en", "de"]), "en");
assert.strictEqual(resolveLocaleKey("zh-Hant-TW", ["zh-Hant", "zh"]), "zh-Hant");
assert.strictEqual(resolveLocaleKey("pt_PT", ["pt-PT", "pt"]), "pt-PT");
assert.strictEqual(resolveLocaleKey("xx", ["en"]), null);
assert.deepStrictEqual(loader.artifactPaths(["ja"], ["plural"]), ["plural-rules.json"]);
assert.deepStrictEqual(loader.artifactPaths(["ja", "de"], ["units"]), ["units/ja.json", "units/de.json"]);
assert.deepStrictEqual(loader.artifactPaths(["en-US"], ["units"]), ["units/en-US.json"]);
checks += 6;

// ------------------------------------------------------------ package
same("release", mod.release(), Rhoella.Cldr.release());
same("locales", mod.locales(), Rhoella.Cldr.locales());
same("release is the pinned CLDR release", mod.release(), sourceManifest.cldr_release);

// -------------------------------------------------------------- plural
const cldrOracle = oracle("cldr-oracle.json");
for (const locale of ORACLE_LOCALES) {
  const tables = cldrOracle.plural[locale] ?? {};
  for (const type of Object.keys(tables)) {
    const table = tables[type] as Record<string, string>;
    for (const [number, want] of Object.entries(table)) {
      same(
        `plural_category ${locale}/${type}/${number}`,
        mod.plural_category(number, locale, type),
        want,
      );
      same(
        `pluralCategory pure ${locale}/${type}/${number}`,
        Rhoella.pluralCategory(number, locale, type as "cardinal" | "ordinal"),
        want,
      );
    }
    same(
      `plural_rules ${locale}/${type}`,
      mod.plural_rules(locale, type),
      Rhoella.Cldr.pluralRules(locale, type as "cardinal" | "ordinal"),
    );
  }
}
same("plural_category unknown locale", mod.plural_category("1", "zz"), "other");
same("plural_category unknown locale pure", Rhoella.pluralCategory("1", "zz"), "other");
same("plural_rules unknown locale", mod.plural_rules("zz", "cardinal"), null);
same("plural_rules default type", mod.plural_rules("en"), Rhoella.Cldr.pluralRules("en"));
same("plural_category default locale", mod.plural_category("1"), Rhoella.pluralCategory("1"));

for (const c of oracle("plural-ranges-oracle.json").cases) {
  if (!resolvedInSubset(c.locale)) continue;
  caseSame(
    `plural_range ${c.kind} ${c.locale} ${c.start}/${c.end}`,
    c.locale,
    mod.plural_range(String(c.start), String(c.end), c.locale),
    Rhoella.pluralRange(String(c.start), String(c.end), c.locale),
    c.want,
  );
}

// ---------------------------------------------------------------- list
for (const c of oracle("list-styles-oracle.json").cases) {
  if (c.kind !== "list" || !resolvedInSubset(c.locale)) continue;
  caseSame(
    `list ${c.locale}/${c.conj}/${c.style} [${c.items.join("|")}]`,
    c.locale,
    mod.list(c.items, c.locale, c.conj, c.style),
    Rhoella.list(c.items, { locale: c.locale, conj: c.conj, style: c.style }),
    c.want,
  );
}
same("list defaults", mod.list(["A", "B", "C"]), Rhoella.list(["A", "B", "C"]));
same("list_patterns", mod.list_patterns(), Rhoella.Cldr.listPatterns());

// -------------------------------------------------------- display names
for (const [locale, kind, code, want] of oracle("display-names-oracle.json").cases as [
  string,
  string,
  string,
  string | null,
][]) {
  if (!resolvedInSubset(locale)) continue;
  caseSame(
    `display_name ${locale}/${kind}/${code}`,
    locale,
    mod.display_name(code, locale, kind),
    Rhoella.displayName(code, locale, kind as "language" | "script" | "territory"),
    want,
  );
}
for (const locale of [...ORACLE_LOCALES, "zz"]) {
  for (const kind of ["language", "script", "territory"]) {
    same(`code_pattern ${locale}/${kind}`, mod.code_pattern(kind, locale), Rhoella.codePattern(kind, locale));
  }
  same(
    "locale_display_pattern",
    mod.locale_display_pattern(locale),
    Rhoella.localeDisplayPattern(locale),
  );
}
for (const c of oracle("locale-display-pattern-oracle.json").cases) {
  if (c.kind === "unknown") {
    same(`locale_display_pattern unknown ${c.locale}`, mod.locale_display_pattern(c.locale), null);
    continue;
  }
  if (!resolvedInSubset(c.locale)) continue;
  caseSame(
    `locale_display_pattern ${c.locale}`,
    c.locale,
    mod.locale_display_pattern(c.locale),
    Rhoella.localeDisplayPattern(c.locale),
    c.want,
  );
}
for (const c of oracle("subdivision-names-oracle.json").cases) {
  if (c.kind === "subdivision_names" || c.kind === "ladder") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `subdivision_names ${c.locale}`,
      c.locale,
      mod.subdivision_names(c.locale),
      Rhoella.subdivisionNames(c.locale),
      c.want,
    );
  } else if (c.kind === "unknown") {
    same(`subdivision_names unknown ${c.locale}`, mod.subdivision_names(c.locale), null);
  } else if (c.kind === "subdivision_name") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `subdivision_name ${c.code}/${c.locale}`,
      c.locale,
      mod.subdivision_name(c.code, c.locale),
      Rhoella.subdivisionName(c.code, c.locale),
      c.want,
    );
  }
}

// -------------------------------------------------------------- number
for (const locale of [...ORACLE_LOCALES, "zz"]) {
  same(`number_symbols ${locale}`, mod.number_symbols(locale), Rhoella.numberSymbols(locale));
  same(`number_format ${locale}`, mod.number_format(locale), Rhoella.numberFormat(locale));
  same(`number_patterns ${locale}`, mod.number_patterns(locale), Rhoella.numberPatterns(locale));
  same(
    `compact_decimal_formats ${locale}`,
    mod.compact_decimal_formats(locale),
    Rhoella.compactDecimalFormats(locale),
  );
  same(`currency_spacing ${locale}`, mod.currency_spacing(locale), Rhoella.currencySpacing(locale));
  same(
    `default_numbering_system ${locale}`,
    mod.default_numbering_system(locale),
    Rhoella.defaultNumberingSystem(locale),
  );
  same(
    `other_numbering_systems ${locale}`,
    mod.other_numbering_systems(locale),
    Rhoella.otherNumberingSystems(locale),
  );
  for (const system of ["latn", "arab", "hanidec"]) {
    same(
      `number_symbols_for ${locale}/${system}`,
      mod.number_symbols_for(locale, system),
      Rhoella.numberSymbolsFor(locale, system),
    );
  }
}
same("number_symbols_for default", mod.number_symbols_for("en"), Rhoella.numberSymbolsFor("en"));
for (const c of oracle("number-patterns-oracle.json").cases) {
  if (c.kind === "unknown") {
    same(`number_patterns unknown ${c.locale}`, mod.number_patterns(c.locale), null);
    continue;
  }
  if (!resolvedInSubset(c.locale)) continue;
  caseSame(
    `number_patterns ${c.kind} ${c.locale}`,
    c.locale,
    mod.number_patterns(c.locale),
    Rhoella.numberPatterns(c.locale),
    c.want,
  );
}
for (const c of oracle("numbers-families-oracle.json").cases) {
  if (c.locale === undefined || !resolvedInSubset(c.locale)) continue;
  if (c.kind === "compact_decimal_formats") {
    caseSame(
      `compact_decimal_formats ${c.locale}`,
      c.locale,
      mod.compact_decimal_formats(c.locale),
      Rhoella.compactDecimalFormats(c.locale),
      c.want,
    );
  } else if (c.kind === "currency_spacing") {
    caseSame(
      `currency_spacing ${c.locale}`,
      c.locale,
      mod.currency_spacing(c.locale),
      Rhoella.currencySpacing(c.locale),
      c.want,
    );
  } else if (c.kind === "compact_decimal_pattern") {
    caseSame(
      `compact_decimal_pattern ${c.locale}/${c.magnitude}/${c.count}/${c.style}`,
      c.locale,
      mod.compact_decimal_pattern(c.locale, String(c.magnitude), c.count, c.style),
      Rhoella.compactDecimalPattern(c.locale, c.magnitude, c.count, c.style),
      c.want,
    );
  } else if (c.kind === "number_symbols_for") {
    caseSame(
      `number_symbols_for ${c.locale}/${c.numbering_system}`,
      c.locale,
      mod.number_symbols_for(c.locale, c.numbering_system),
      Rhoella.numberSymbolsFor(c.locale, c.numbering_system),
      c.want,
    );
  }
}
for (const c of oracle("numbering-systems-oracle.json").cases) {
  if (c.kind === "system") {
    same(`numbering_system ${c.code}`, mod.numbering_system(c.code), c.want);
    same(`numberingSystem pure ${c.code}`, Rhoella.numberingSystem(c.code), c.want);
  } else if (c.kind === "unknown_system") {
    same(`numbering_system unknown ${c.code}`, mod.numbering_system(c.code), null);
  } else if (c.kind === "default" || c.kind === "ladder_default") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `default_numbering_system ${c.locale}`,
      c.locale,
      mod.default_numbering_system(c.locale),
      Rhoella.defaultNumberingSystem(c.locale),
      c.want,
    );
  } else if (c.kind === "other" || c.kind === "ladder_other") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `other_numbering_systems ${c.locale}`,
      c.locale,
      mod.other_numbering_systems(c.locale),
      Rhoella.otherNumberingSystems(c.locale),
      c.want,
    );
  } else if (c.kind === "unknown_locale_default") {
    same(`default_numbering_system unknown ${c.locale}`, mod.default_numbering_system(c.locale), null);
  } else if (c.kind === "unknown_locale_other") {
    same(`other_numbering_systems unknown ${c.locale}`, mod.other_numbering_systems(c.locale), null);
  }
}
same("numbering_systems", mod.numbering_systems(), Rhoella.numberingSystems());

// --------------------------------------------------------------- dates
for (const locale of [...ORACLE_LOCALES, "zz"]) {
  for (const kind of ["date", "time", "datetime"]) {
    for (const width of ["full", "long", "medium", "short"]) {
      same(
        `date_pattern ${locale}/${kind}/${width}`,
        mod.date_pattern(locale, kind, width),
        Rhoella.datePattern(locale, kind, width),
      );
    }
  }
  for (const skeleton of ["yMd", "yMMMd", "yMEd", "Hm", "hm", "Md", "MMMMd", "yQQQ", "no-such-skeleton"]) {
    same(
      `date_skeleton ${locale}/${skeleton}`,
      mod.date_skeleton(locale, skeleton),
      Rhoella.dateSkeleton(locale, skeleton),
    );
  }
  same(
    `interval_format_fallback ${locale}`,
    mod.interval_format_fallback(locale),
    Rhoella.intervalFormatFallback(locale),
  );
  for (const field of ["year", "quarter", "month", "week", "day", "weekday", "hour", "minute", "second"]) {
    same(
      `date_field_name ${field}/${locale}`,
      mod.date_field_name(field, locale),
      Rhoella.dateFieldName(field, locale),
    );
    for (const offset of [-2, -1, 0, 1, 2]) {
      same(
        `relative_date ${field}/${offset}/${locale}`,
        mod.relative_date(field, offset, locale),
        Rhoella.relativeDate(field, offset, locale),
      );
    }
    for (const count of ["1", "2", "5"]) {
      for (const direction of ["future", "past"]) {
        sameCall(
          `relative_time_pattern ${field}/${count}/${locale}/${direction}`,
          () => mod.relative_time_pattern(field, count, locale, direction),
          () => Rhoella.relativeTimePattern(field, count, locale, direction),
        );
      }
    }
  }
}
for (const c of oracle("date-intervals-oracle.json").cases) {
  if (!resolvedInSubset(c.locale)) continue;
  if (c.kind === "fallback") {
    caseSame(
      `interval_format_fallback ${c.locale}`,
      c.locale,
      mod.interval_format_fallback(c.locale),
      Rhoella.intervalFormatFallback(c.locale),
      c.want,
    );
  } else if (c.kind === "patterns") {
    caseSame(
      `date_interval_patterns ${c.locale}/${c.skeleton}`,
      c.locale,
      mod.date_interval_patterns(c.locale, c.skeleton),
      Rhoella.dateIntervalPatterns(c.locale, c.skeleton),
      c.want,
    );
  } else if (c.kind === "pattern") {
    caseSame(
      `date_interval_pattern ${c.locale}/${c.skeleton}/${c.diff}`,
      c.locale,
      mod.date_interval_pattern(c.locale, c.skeleton, c.diff),
      Rhoella.dateIntervalPattern(c.locale, c.skeleton, c.diff),
      c.want,
    );
  }
}

// --------------------------------------------------------- day periods
for (const c of oracle("day-periods-oracle.json").cases) {
  if (c.kind === "rules") {
    if (c.scope === "unknown") {
      same(`day_period_rules unknown ${c.locale}`, mod.day_period_rules(c.locale), null);
    } else if (resolvedInSubset(c.locale)) {
      caseSame(
        `day_period_rules ${c.locale}`,
        c.locale,
        mod.day_period_rules(c.locale),
        Rhoella.dayPeriodRules(c.locale),
        c.want,
      );
    }
  } else if (c.kind === "day_period") {
    if (c.scope === "unknown") {
      same(`day_period unknown ${c.locale}`, mod.day_period(c.time, c.locale, c.type), c.want);
    } else if (resolvedInSubset(c.locale)) {
      caseSame(
        `day_period ${c.locale}/${c.time}/${c.type}`,
        c.locale,
        mod.day_period(c.time, c.locale, c.type),
        Rhoella.dayPeriod(c.time, c.locale, c.type),
        c.want,
      );
    }
  }
}

// ----------------------------------------------------------- calendars
for (const locale of [...ORACLE_LOCALES, "zz"]) {
  same(`calendar_symbols ${locale}`, mod.calendar_symbols(locale), Rhoella.calendarSymbols(locale));
  same(
    `calendar_preference ${locale}`,
    mod.calendar_preference(locale),
    Rhoella.calendarPreference(locale),
  );
  same(`time_data ${locale}`, mod.time_data(locale), Rhoella.timeData(locale));
  same(`week_data ${locale}`, mod.week_data(locale), Rhoella.weekData(locale));
  same(`delimiters ${locale}`, mod.delimiters(locale), Rhoella.delimiters(locale));
}
for (const c of oracle("calendar-oracle.json").cases) {
  if (c.kind !== "table" || !resolvedInSubset(c.locale)) continue;
  caseSame(
    `calendar_symbols_in ${c.locale}/${c.calendar}`,
    c.locale,
    mod.calendar_symbols_in(c.locale, c.calendar),
    Rhoella.calendarSymbols(c.locale, c.calendar),
    c.want,
  );
}
for (const c of oracle("calendar-supplemental-oracle.json").cases) {
  if (c.kind === "calendar_preference") {
    if (c.scope === "unknown") {
      same(`calendar_preference unknown ${c.locale}`, mod.calendar_preference(c.locale), null);
    } else if (resolvedInSubset(c.locale)) {
      caseSame(
        `calendar_preference ${c.locale}`,
        c.locale,
        mod.calendar_preference(c.locale),
        Rhoella.calendarPreference(c.locale),
        c.want,
      );
    }
  } else if (c.kind === "time_data") {
    if (c.scope === "unknown") {
      same(`time_data unknown ${c.locale}`, mod.time_data(c.locale), null);
    } else if (resolvedInSubset(c.locale)) {
      caseSame(
        `time_data ${c.locale}`,
        c.locale,
        mod.time_data(c.locale),
        Rhoella.timeData(c.locale),
        c.want,
      );
    }
  }
}
for (const c of oracle("week-data-oracle.json").cases) {
  if (c.kind === "unknown") {
    same(`week_data unknown ${c.locale}`, mod.week_data(c.locale), null);
  } else if (resolvedInSubset(c.locale)) {
    caseSame(
      `week_data ${c.kind} ${c.locale}`,
      c.locale,
      mod.week_data(c.locale),
      Rhoella.weekData(c.locale),
      c.want,
    );
  }
}

// ----------------------------------------------------------- time zones
for (const c of oracle("time-zones-oracle.json").cases) {
  if (c.kind === "zone_metazone") {
    same(`time_zone_metazone ${c.zone}`, mod.time_zone_metazone(c.zone), c.want);
    same(`timeZoneMetazone pure ${c.zone}`, Rhoella.timeZoneMetazone(c.zone), c.want);
  } else if (c.kind === "formats") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `time_zone_formats ${c.locale}`,
      c.locale,
      mod.time_zone_formats(c.locale),
      Rhoella.timeZoneFormats(c.locale),
      c.want,
    );
  } else if (c.kind === "exemplar_city") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `time_zone_exemplar_city ${c.zone}/${c.locale}`,
      c.locale,
      mod.time_zone_exemplar_city(c.zone, c.locale),
      Rhoella.timeZoneExemplarCity(c.zone, c.locale),
      c.want,
    );
  } else if (c.kind === "zone_name") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `time_zone_name ${c.zone}/${c.locale}/${c.width}/${c.tz_kind}`,
      c.locale,
      mod.time_zone_name(c.zone, c.locale, c.width, c.tz_kind),
      Rhoella.timeZoneName(c.zone, c.locale, c.width, c.tz_kind),
      c.want,
    );
  } else if (c.kind === "metazone_name") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `metazone_name ${c.metazone}/${c.locale}/${c.width}/${c.tz_kind}`,
      c.locale,
      mod.metazone_name(c.metazone, c.locale, c.width, c.tz_kind),
      Rhoella.metazoneName(c.metazone, c.locale, c.width, c.tz_kind),
      c.want,
    );
  }
}

// ---------------------------------------------------------------- units
const UNIT_IDS = [
  "length-kilometer",
  "length-meter",
  "speed-kilometer-per-hour",
  "mass-kilogram",
  "duration-hour",
  "temperature-celsius",
  "digital-gigabyte",
  "volume-liter",
  "area-square-meter",
];
for (const locale of [...ORACLE_LOCALES, "zz"]) {
  for (const unit of UNIT_IDS) {
    for (const form of ["long", "short", "narrow"]) {
      same(
        `unit_name ${unit}/${locale}/${form}`,
        mod.unit_name(unit, locale, form),
        Rhoella.unitName(unit, locale, form),
      );
      for (const count of ["0", "1", "2", "5", "21", "1.5"]) {
        same(
          `unit_pattern ${unit}/${count}/${locale}/${form}`,
          mod.unit_pattern(unit, count, locale, form),
          Rhoella.unitPattern(unit, count, locale, form),
        );
      }
    }
  }
  for (const compound of ["per", "times", "power2", "power3"]) {
    for (const form of ["long", "short", "narrow"]) {
      for (const count of [null, "1", "2"]) {
        if (count !== null && (compound === "per" || compound === "times")) continue;
        same(
          `unit_compound_pattern ${compound}/${count}/${locale}/${form}`,
          mod.unit_compound_pattern(compound, count, locale, form),
          Rhoella.unitCompoundPattern(compound, count, locale, form),
        );
      }
    }
  }
  same(
    `unit_preferences ${locale}`,
    mod.unit_preferences(locale),
    Rhoella.unitPreferences(locale),
  );
  for (const category of ["length", "mass", "temperature", "duration"]) {
    for (const usage of ["default", "road", "person"]) {
      same(
        `unit_preference ${category}/${usage}/${locale}`,
        mod.unit_preference(category, locale, usage),
        Rhoella.unitPreference(category, locale, usage),
      );
    }
  }
  for (const unit of UNIT_IDS) {
    for (const form of ["long", "short"]) {
      same(
        `unit_gender ${unit}/${locale}/${form}`,
        mod.unit_gender(unit, locale, form),
        Rhoella.unitGender(unit, locale, form),
      );
    }
  }
}
const unitCompoundPowers: Array<[string, string | null, string, string]> = [
  ["power2", null, "en", "long"],
  ["power3", "1", "en", "long"],
  ["per", null, "de", "long"],
  ["times", null, "de", "long"],
  ["power2", "1", "ja", "long"],
];
for (const [compound, count, locale, form] of unitCompoundPowers) {
  same(
    `unit_compound_pattern ${compound}/${count}/${locale}/${form}`,
    mod.unit_compound_pattern(compound, count, locale, form),
    Rhoella.unitCompoundPattern(compound, count, locale, form),
  );
}
for (const c of oracle("mixed-units-oracle.json").cases) {
  if (!resolvedInSubset(c.locale)) continue;
  if (c.kind === "sequence") {
    caseSame(
      `unit_sequence ${c.locale}/${c.form} [${c.items.join("|")}]`,
      c.locale,
      mod.unit_sequence(c.items, c.locale, c.form),
      Rhoella.unitSequence(c.items, c.locale, c.form),
      c.want,
    );
  } else if (c.kind === "coordinate_name") {
    caseSame(
      `coordinate_unit_name ${c.locale}/${c.form}`,
      c.locale,
      mod.coordinate_unit_name(c.locale, c.form),
      Rhoella.coordinateUnitName(c.locale, c.form),
      c.want,
    );
  } else if (c.kind === "coordinate_pattern") {
    caseSame(
      `coordinate_unit_pattern ${c.direction}/${c.locale}/${c.form}`,
      c.locale,
      mod.coordinate_unit_pattern(c.direction, c.locale, c.form),
      Rhoella.coordinateUnitPattern(c.direction, c.locale, c.form),
      c.want,
    );
  } else if (c.kind === "duration") {
    caseSame(
      `duration_pattern ${c.type}/${c.locale}`,
      c.locale,
      mod.duration_pattern(c.type, c.locale),
      Rhoella.durationPattern(c.type, c.locale),
      c.want,
    );
  }
}
for (const c of oracle("unit-preferences-oracle.json").cases) {
  if (c.kind === "preferences") {
    if (c.scope === "unknown") {
      same(`unit_preferences unknown ${c.locale}`, mod.unit_preferences(c.locale), null);
    } else if (resolvedInSubset(c.locale)) {
      caseSame(
        `unit_preferences ${c.locale}`,
        c.locale,
        mod.unit_preferences(c.locale),
        Rhoella.unitPreferences(c.locale),
        c.want,
      );
    }
  } else if (c.kind === "preference") {
    if (c.scope === "unknown") {
      same(
        `unit_preference unknown ${c.locale}/${c.category}`,
        mod.unit_preference(c.category, c.locale, c.usage),
        null,
      );
    } else if (resolvedInSubset(c.locale)) {
      caseSame(
        `unit_preference ${c.locale}/${c.category}/${c.usage}`,
        c.locale,
        mod.unit_preference(c.category, c.locale, c.usage),
        Rhoella.unitPreference(c.category, c.locale, c.usage),
        c.want,
      );
    }
  }
}

// ------------------------------------------------------------- currency
const CURRENCIES = ["USD", "EUR", "JPY", "GBP", "CNY", "CHF", "RUB", "TRY", "INR"];
for (const locale of [...ORACLE_LOCALES, "zz"]) {
  for (const code of CURRENCIES) {
    same(
      `currency_name ${code}/${locale}`,
      mod.currency_name(code, locale),
      Rhoella.currencyName(code, locale),
    );
    for (const form of ["standard", "narrow"]) {
      same(
        `currency_symbol ${code}/${locale}/${form}`,
        mod.currency_symbol(code, locale, form),
        Rhoella.currencySymbol(code, locale, form),
      );
    }
    for (const count of ["1", "2", "5"]) {
      same(
        `currency_pattern ${code}/${count}/${locale}`,
        mod.currency_pattern(code, count, locale),
        Rhoella.currencyPattern(code, count, locale),
      );
    }
  }
}
for (const c of oracle("currency-fractions-oracle.json").cases) {
  same(`currency_fraction ${c.code}`, mod.currency_fraction(c.code), c.want);
  same(`currencyFraction pure ${c.code}`, Rhoella.currencyFraction(c.code), c.want);
}

// ------------------------------------------------------------ collation
const goldens = oracle("collation-goldens.json") as [string, [string, string][]][];
let collationCases = 0;
for (const [locale, cases] of goldens) {
  if (locale !== "root" && !ORACLE_LOCALES.includes(locale)) continue;
  const loc = locale === "root" ? null : locale;
  for (const [word, want] of cases) {
    sameHex(
      `collation_sort_key ${locale}/${JSON.stringify(word)}`,
      mod.collation_sort_key(word, loc),
      want,
    );
    collationCases += 1;
  }
}
// Order agreement: every golden pair compares by its keys' order.
const rootWords = (goldens.find(([l]) => l === "root") ?? ["root", []])[1] as [string, string][];
for (let i = 0; i < rootWords.length; i += 1) {
  for (let j = i + 1; j < rootWords.length; j += 1) {
    const [wa, ka] = rootWords[i]!;
    const [wb, kb] = rootWords[j]!;
    const want = ka < kb ? -1 : ka > kb ? 1 : 0;
    same(`collation_compare root ${wa}/${wb}`, mod.collation_compare(wa, wb, null), want);
    same(`collation_compare ${wa}/${wb}`, mod.collation_compare(wa, wb), want);
  }
}
// root + the tailored locales the subset carries (ja, ru): 14 golden keys.
assert.ok(collationCases >= 10, `the collation goldens covered ${collationCases} words`);
same("collation_compare locale", mod.collation_compare("a", "b", "ja"), -1);
same("collation_compare equal", mod.collation_compare("abc", "abc", "de"), 0);

// The runtime collation options + search oracle (en → the root table).
interface CollationOracle {
  locale: string;
  strings: string[];
  cases: Array<{ name: string; options: Record<string, unknown>; signs: string }>;
  search: Array<{ name: string; haystack: string; needle: string; options: Record<string, unknown>; want: [number, number] | null }>;
}
const collationOracle = oracle("collation-options-oracle.json") as CollationOracle;
function camelOptions(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (raw["strength"] !== undefined) out.strength = raw["strength"];
  if (raw["case_first"] !== undefined) out.caseFirst = raw["case_first"];
  if (raw["case_level"] !== undefined) out.caseLevel = raw["case_level"];
  if (raw["numeric"] !== undefined) out.numeric = raw["numeric"];
  if (raw["ignore_punctuation"] !== undefined) out.ignorePunctuation = raw["ignore_punctuation"];
  return out;
}
const signOf = (n: number): string => (n < 0 ? "-" : n > 0 ? "+" : "0");
for (const c of collationOracle.cases) {
  const options = camelOptions(c.options);
  let idx = 0;
  const n = collationOracle.strings.length;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const got = mod.collation_compare(
        collationOracle.strings[i],
        collationOracle.strings[j],
        collationOracle.locale,
        options,
      );
      assert.strictEqual(
        signOf(got),
        c.signs[idx],
        `${c.name}: ${JSON.stringify(collationOracle.strings[i])} vs ${JSON.stringify(collationOracle.strings[j])}`,
      );
      idx += 1;
      checks += 1;
    }
  }
  // The same options as the core's JSON text form.
  const first = collationOracle.strings[0] as string;
  const second = collationOracle.strings[1] as string;
  assert.strictEqual(
    signOf(mod.collation_compare(first, second, collationOracle.locale, JSON.stringify(c.options))),
    c.signs[0],
    `${c.name}: the JSON text options`,
  );
  checks += 1;
}
for (const c of collationOracle.search) {
  same(
    `collation_search ${c.name}`,
    mod.collation_search(c.haystack, c.needle, collationOracle.locale, camelOptions(c.options)),
    c.want,
  );
}
assert.throws(
  () => mod.collation_compare("a", "b", "en", { bogus: true }),
  /unknown collation option/,
  "an unknown collation option is refused",
);
checks += 1;

// --------------------------------------------------------------- locale
for (const c of oracle("parent-locales-oracle.json").cases) {
  if (c.kind === "parent_locale") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `parent_locale ${c.scope} ${c.locale}`,
      c.locale,
      mod.parent_locale(c.locale),
      Rhoella.parentLocale(c.locale),
      c.want,
    );
  } else if (c.kind === "collation_parent") {
    if (!resolvedInSubset(c.locale)) continue;
    caseSame(
      `collation_parent ${c.locale}`,
      c.locale,
      mod.collation_parent(c.locale),
      Rhoella.collationParent(c.locale),
      c.want,
    );
  }
}
for (const c of oracle("locale-aliases-oracle.json").cases) {
  // The alias tables are root artifacts — the subset carries them whole.
  same(`canonical_locale ${c.kind} ${c.locale}`, mod.canonical_locale(c.locale), c.want);
  same(`canonicalLocale pure ${c.kind} ${c.locale}`, Rhoella.canonicalLocale(c.locale), c.want);
}
for (const c of oracle("likely-subtags-oracle.json").cases) {
  // The likely-subtags table is a root artifact — whole in the subset.
  if (c.kind === "maximize") {
    same(`maximize_locale ${c.scope} ${c.locale}`, mod.maximize_locale(c.locale), c.want);
    same(`maximizeLocale pure ${c.scope} ${c.locale}`, Rhoella.maximizeLocale(c.locale), c.want);
  } else if (c.kind === "minimize") {
    same(
      `minimize_locale ${c.scope} ${c.locale}/${c.favor}`,
      mod.minimize_locale(c.locale, c.favor),
      c.want,
    );
    same(
      `minimizeLocale pure ${c.scope} ${c.locale}/${c.favor}`,
      Rhoella.minimizeLocale(c.locale, c.favor),
      c.want,
    );
  }
}
for (const c of oracle("language-matching-oracle.json").cases) {
  same(
    `language_match_distance ${c.desired}/${c.supported}`,
    mod.language_match_distance(c.desired, c.supported),
    c.want,
  );
  same(
    `languageMatchDistance pure ${c.desired}/${c.supported}`,
    Rhoella.languageMatchDistance(c.desired, c.supported),
    c.want,
  );
}
same("language_matching", mod.language_matching(), Rhoella.languageMatching());
for (const c of oracle("measurement-data-oracle.json").cases) {
  if (c.kind === "unknown") {
    same(`measurement_data unknown ${c.locale}`, mod.measurement_data(c.locale), null);
  } else if (resolvedInSubset(c.locale)) {
    caseSame(
      `measurement_data ${c.locale}`,
      c.locale,
      mod.measurement_data(c.locale),
      Rhoella.measurementData(c.locale),
      c.want,
    );
  }
}
for (const c of oracle("cldr-misc-oracle.json").cases) {
  if (c.locale === undefined) continue;
  if (c.scope === "unknown") {
    if (c.kind === "layout") {
      same(`locale_layout unknown ${c.locale}`, mod.locale_layout(c.locale), null);
    } else if (c.kind === "context_transforms") {
      same(`context_transforms unknown ${c.locale}`, mod.context_transforms(c.locale), null);
    } else if (c.kind === "character_labels") {
      same(`character_labels unknown ${c.locale}`, mod.character_labels(c.locale), null);
    } else if (c.kind === "typographic_names") {
      same(`typographic_names unknown ${c.locale}`, mod.typographic_names(c.locale), null);
    } else if (c.kind === "exemplar_characters") {
      same(`exemplar_characters unknown ${c.locale}`, mod.exemplar_characters(c.locale), null);
    } else if (c.kind === "context_transform") {
      same(
        `context_transform unknown ${c.locale}`,
        mod.context_transform(c.locale, c.usage, c.context),
        null,
      );
    } else if (c.kind === "character_label") {
      same(`character_label unknown ${c.locale}`, mod.character_label(c.locale, c.key), null);
    } else if (c.kind === "character_label_pattern") {
      same(
        `character_label_pattern unknown ${c.locale}`,
        mod.character_label_pattern(c.locale, c.key),
        null,
      );
    } else if (c.kind === "typographic_name") {
      same(`typographic_name unknown ${c.locale}`, mod.typographic_name(c.locale, c.code), null);
    }
    continue;
  }
  if (!resolvedInSubset(c.locale)) continue;
  if (c.kind === "layout") {
    caseSame(
      `locale_layout ${c.locale}`,
      c.locale,
      mod.locale_layout(c.locale),
      Rhoella.localeLayout(c.locale),
      c.want,
    );
  } else if (c.kind === "context_transforms") {
    caseSame(
      `context_transforms ${c.locale}`,
      c.locale,
      mod.context_transforms(c.locale),
      Rhoella.contextTransforms(c.locale),
      c.want,
    );
  } else if (c.kind === "context_transform") {
    caseSame(
      `context_transform ${c.locale}/${c.usage}/${c.context}`,
      c.locale,
      mod.context_transform(c.locale, c.usage, c.context),
      Rhoella.contextTransform(c.locale, c.usage, c.context),
      c.want,
    );
  } else if (c.kind === "character_labels") {
    caseSame(
      `character_labels ${c.locale}`,
      c.locale,
      mod.character_labels(c.locale),
      Rhoella.characterLabels(c.locale),
      c.want,
    );
  } else if (c.kind === "character_label") {
    caseSame(
      `character_label ${c.locale}/${c.key}`,
      c.locale,
      mod.character_label(c.locale, c.key),
      Rhoella.characterLabel(c.locale, c.key),
      c.want,
    );
  } else if (c.kind === "character_label_pattern") {
    caseSame(
      `character_label_pattern ${c.locale}/${c.key}`,
      c.locale,
      mod.character_label_pattern(c.locale, c.key),
      Rhoella.characterLabelPattern(c.locale, c.key),
      c.want,
    );
  } else if (c.kind === "typographic_names") {
    caseSame(
      `typographic_names ${c.locale}`,
      c.locale,
      mod.typographic_names(c.locale),
      Rhoella.typographicNames(c.locale),
      c.want,
    );
  } else if (c.kind === "typographic_name") {
    caseSame(
      `typographic_name ${c.locale}/${c.code}`,
      c.locale,
      mod.typographic_name(c.locale, c.code),
      Rhoella.typographicName(c.locale, c.code),
      c.want,
    );
  } else if (c.kind === "exemplar_characters") {
    caseSame(
      `exemplar_characters ${c.locale}`,
      c.locale,
      mod.exemplar_characters(c.locale),
      Rhoella.exemplarCharacters(c.locale),
      c.want,
    );
  }
}

// ----------------------------------------------------------------- RBNF
for (const locale of [...ORACLE_LOCALES, "zz"]) {
  same(`rbnf ${locale}`, mod.rbnf(locale), Rhoella.Cldr.rbnf(locale));
  if (locale === "zz") {
    assert.throws(() => mod.rbnf_rulesets("zz"), /CldrError/, "rbnf_rulesets is loud for a missing locale");
    checks += 1;
  } else {
    same(`rbnf_rulesets ${locale}`, mod.rbnf_rulesets(locale), Rhoella.rbnfRulesets(locale));
  }
}
for (const locale of ORACLE_LOCALES) {
  const spelloutTable = cldrOracle.spellout[locale]?.cases ?? {};
  for (const [number, want] of Object.entries(spelloutTable)) {
    if (typeof want !== "string") continue;
    same(
      `spellout ${locale}/${number}`,
      mod.spellout(Number(number), locale),
      Rhoella.spellout(Number(number), { locale }),
    );
    same(`spellout vs oracle ${locale}/${number}`, mod.spellout(Number(number), locale), want);
  }
  const ordinalTable = cldrOracle.ordinal[locale]?.cases ?? {};
  for (const [number, want] of Object.entries(ordinalTable)) {
    if (typeof want !== "string") continue;
    same(
      `ordinal ${locale}/${number}`,
      mod.ordinal(Number(number), locale),
      Rhoella.ordinal(Number(number), { locale }),
    );
    same(`ordinal vs oracle ${locale}/${number}`, mod.ordinal(Number(number), locale), want);
  }
  for (const text of ["1.5", "-0.25", "3.5"]) {
    same(
      `spellout_decimal ${locale}/${text}`,
      mod.spellout_decimal(text, locale),
      Rhoella.spellout(Number(text), { locale }),
    );
    same(
      `ordinal_decimal ${locale}/${text}`,
      mod.ordinal_decimal(text, locale),
      Rhoella.ordinal(Number(text), { locale }),
    );
  }
}
same(
  "spellout non-integer number",
  mod.spellout(1.5, "en"),
  Rhoella.spellout(1.5, { locale: "en" }),
);
same(
  "spellout explicit ruleset",
  mod.spellout(42, "de", "spellout-cardinal-feminine"),
  Rhoella.spellout(42, { locale: "de", ruleset: "spellout-cardinal-feminine" }),
);

// ------------------------------------------------- supplemental families
for (const c of oracle("territory-containment-oracle.json").cases) {
  if (c.kind === "containment") {
    same(`territory_containment ${c.code}`, mod.territory_containment(c.code), c.want);
    same(`territoryContainment pure ${c.code}`, Rhoella.territoryContainment(c.code), c.want);
  } else if (c.kind === "contains") {
    same(`territory_contains ${c.code}`, mod.territory_contains(c.code), c.want);
    same(`territoryContains pure ${c.code}`, Rhoella.territoryContains(c.code), c.want);
  } else if (c.kind === "containers") {
    same(`territory_containers ${c.code}`, mod.territory_containers(c.code), c.want);
    same(`territoryContainers pure ${c.code}`, Rhoella.territoryContainers(c.code), c.want);
  } else if (c.kind === "unknown_containment" || c.kind === "unknown_contains") {
    same(
      `territory unknown ${c.kind} ${c.code}`,
      c.kind === "unknown_containment"
        ? mod.territory_containment(c.code)
        : mod.territory_contains(c.code),
      null,
    );
  } else if (c.kind === "unknown_containers") {
    same(`territory_containers unknown ${c.code}`, mod.territory_containers(c.code), []);
  }
}
for (const c of oracle("windows-zones-oracle.json").cases) {
  if (c.kind === "zone") {
    same(`windows_zone ${c.windows}`, mod.windows_zone(c.windows), c.want);
    same(`windowsZone pure ${c.windows}`, Rhoella.windowsZone(c.windows), c.want);
  } else if (c.kind === "zone_territory" || c.kind === "fallback") {
    same(
      `windows_zone ${c.windows}/${c.territory}`,
      mod.windows_zone(c.windows, c.territory),
      c.want,
    );
  } else if (c.kind === "unknown_zone") {
    same(`windows_zone unknown ${c.windows}`, mod.windows_zone(c.windows), null);
  } else if (c.kind === "zone_name") {
    same(`windows_zone_name ${c.iana}`, mod.windows_zone_name(c.iana), c.want);
  } else if (c.kind === "unknown_zone_name") {
    same(`windows_zone_name unknown ${c.iana}`, mod.windows_zone_name(c.iana), null);
  }
}
same("windows_zones", mod.windows_zones(), Rhoella.windowsZones());
for (const c of oracle("subdivision-containment-oracle.json").cases) {
  if (c.kind === "contains") {
    same(`subdivision_contains ${c.code}`, mod.subdivision_contains(c.code), c.want);
    same(`subdivisionContains pure ${c.code}`, Rhoella.subdivisionContains(c.code), c.want);
  } else if (c.kind === "container") {
    same(`subdivision_container ${c.code}`, mod.subdivision_container(c.code), c.want);
    same(`subdivisionContainer pure ${c.code}`, Rhoella.subdivisionContainer(c.code), c.want);
  } else if (c.kind === "unknown_contains") {
    same(`subdivision_contains unknown ${c.code}`, mod.subdivision_contains(c.code), null);
  } else if (c.kind === "unknown_container") {
    same(`subdivision_container unknown ${c.code}`, mod.subdivision_container(c.code), null);
  }
}
same("subdivision_containment", mod.subdivision_containment(), Rhoella.subdivisionContainment());
for (const c of oracle("character-fallbacks-oracle.json").cases) {
  same(`character_fallback ${c.code}`, mod.character_fallback(c.code), c.want);
  same(`characterFallback pure ${c.code}`, Rhoella.characterFallback(c.code), c.want);
}
same("character_fallbacks", mod.character_fallbacks(), Rhoella.characterFallbacks());
{
  const g = oracle("grammatical-features-oracle.json");
  same("grammatical_data", mod.grammatical_data(), g.grammatical_data);
  for (const c of g.cases) {
    if (c.kind === "features") {
      if (!resolvedInSubset(c.locale)) continue;
      caseSame(
        `grammatical_features ${c.locale}`,
        c.locale,
        mod.grammatical_features(c.locale),
        Rhoella.grammaticalFeatures(c.locale),
        c.want,
      );
    } else if (c.kind === "derivations") {
      if (!resolvedInSubset(c.locale)) continue;
      caseSame(
        `grammatical_derivations ${c.locale}`,
        c.locale,
        mod.grammatical_derivations(c.locale),
        Rhoella.grammaticalDerivations(c.locale),
        c.want,
      );
    } else if (c.kind === "person_list_gender") {
      if (!resolvedInSubset(c.locale)) continue;
      caseSame(
        `person_list_gender ${c.locale}`,
        c.locale,
        mod.person_list_gender(c.locale),
        Rhoella.personListGender(c.locale),
        c.want,
      );
    }
  }
}
for (const c of oracle("annotations-oracle.json").cases) {
  if (c.kind !== "annotation" || !resolvedInSubset(c.locale)) continue;
  caseSame(
    `emoji_annotation ${c.emoji}/${c.locale}`,
    c.locale,
    mod.emoji_annotation(c.emoji, c.locale),
    Rhoella.emojiAnnotation(c.emoji, c.locale),
    c.want,
  );
}
for (const locale of ORACLE_LOCALES) {
  same(`emoji_annotations ${locale}`, mod.emoji_annotations(locale), Rhoella.emojiAnnotations(locale));
  same(
    `emoji_derived_annotations ${locale}`,
    mod.emoji_derived_annotations(locale),
    Rhoella.emojiDerivedAnnotations(locale),
  );
}
for (const c of oracle("bcp47-oracle.json").cases) {
  if (c.kind === "keyword") {
    same(`bcp47_keyword ${c.key}`, mod.bcp47_keyword(c.key), c.want);
    same(`bcp47Keyword pure ${c.key}`, Rhoella.bcp47Keyword(c.key), c.want);
  } else if (c.kind === "subdivision_alias") {
    same(`subdivision_alias ${c.code}`, mod.subdivision_alias(c.code), c.want);
    same(`subdivisionAlias pure ${c.code}`, Rhoella.subdivisionAlias(c.code), c.want);
  } else if (c.kind === "zone_alias") {
    same(`zone_alias ${c.zone}`, mod.zone_alias(c.zone), c.want);
    same(`zoneAlias pure ${c.zone}`, Rhoella.zoneAlias(c.zone), c.want);
  }
}
same("bcp47_keywords", mod.bcp47_keywords(), Rhoella.bcp47Keywords());
for (const c of oracle("person-names-oracle.json").cases) {
  if (!resolvedInSubset(c.locale)) continue;
  if (c.kind === "names") {
    caseSame(
      `person_names ${c.locale}`,
      c.locale,
      mod.person_names(c.locale),
      Rhoella.personNames(c.locale),
      c.want,
    );
  } else if (c.kind === "order") {
    caseSame(
      `person_name_order ${c.locale}`,
      c.locale,
      mod.person_name_order(c.locale),
      Rhoella.personNameOrder(c.locale),
      c.want,
    );
  } else if (c.kind === "pattern") {
    const options = c.options ?? {};
    caseSame(
      `person_name_pattern ${c.locale} ${JSON.stringify(options)}`,
      c.locale,
      mod.person_name_pattern(
        c.locale,
        options.order ?? null,
        options.length ?? null,
        options.usage ?? null,
        options.formality ?? null,
      ),
      Rhoella.personNamePattern(c.locale, options),
      c.want,
    );
  }
}
for (const c of oracle("extensions-oracle.json").cases) {
  if (c.kind === "keywords") {
    same(`locale_keywords ${c.locale}`, mod.locale_keywords(c.locale), c.want);
    same(`localeKeywords pure ${c.locale}`, Rhoella.localeKeywords(c.locale), c.want);
  } else if (c.locale !== undefined && !resolvedInSubset(c.locale)) {
    continue;
  } else if (c.kind === "segmentations") {
    caseSame(
      `segmentations ${c.locale}`,
      c.locale,
      mod.segmentations(c.locale),
      Rhoella.segmentations(c.locale),
      c.want,
    );
  } else if (c.kind === "sentence_suppressions") {
    caseSame(
      `sentence_suppressions ${c.locale}`,
      c.locale,
      mod.sentence_suppressions(c.locale),
      Rhoella.sentenceSuppressions(c.locale),
      c.want,
    );
  } else if (c.kind === "unit_gender") {
    caseSame(
      `unit_gender ${c.unit}/${c.locale}/${c.form}`,
      c.locale,
      mod.unit_gender(c.unit, c.locale, c.form),
      Rhoella.unitGender(c.unit, c.locale, c.form),
      c.want,
    );
  } else if (c.kind === "unit_grammatical") {
    caseSame(
      `unit_grammatical_pattern ${c.unit}/${c.count}/${c.grammatical_case}/${c.locale}/${c.form}`,
      c.locale,
      mod.unit_grammatical_pattern(c.unit, c.count, c.grammatical_case, c.locale, c.form),
      Rhoella.unitGrammaticalPattern(c.unit, c.count, c.grammatical_case, c.locale, c.form),
      c.want,
    );
  } else if (c.kind === "derived_annotation") {
    caseSame(
      `emoji_derived_annotation ${c.emoji}/${c.locale}`,
      c.locale,
      mod.emoji_derived_annotation(c.emoji, c.locale),
      Rhoella.emojiDerivedAnnotation(c.emoji, c.locale),
      c.want,
    );
  }
}
same("rg_scope", mod.rg_scope(), Rhoella.rgScope());

// ------------------------------------------------- the loader's seals
// A fresh loader starts with nothing of its own registered (the core
// keeps artifact texts registered by an earlier loader across
// set_cldr_manifest — every read is still verified against the current
// manifest's seal).
{
  const freshLoader = await WasmCldrLoader.create({ wasm: mod, baseUrl: server.url });
  assert.strictEqual(freshLoader.loadedPaths().length, 0);
  assert.strictEqual(freshLoader.has("number-symbols.json"), false);
  assert.deepStrictEqual(freshLoader.artifactPaths(["en"], ["number"]), ["number-symbols.json"]);
  assert.strictEqual(typeof mod.number_format("en"), "object");
  checks += 3;
}

// Tampered, truncated and missing artifacts are refused by the loader
// before they reach the wasm seam.
function tamperedCopy(mutate: (dir: string) => void): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rhoella-wasm-cldr-tamper-"));
  fs.copyFileSync(path.join(subsetDir, "manifest.json"), path.join(dir, "manifest.json"));
  for (const artifact of ["plural-rules.json", "units/en.json", "units/ja.json"]) {
    fs.mkdirSync(path.dirname(path.join(dir, artifact)), { recursive: true });
    fs.copyFileSync(path.join(subsetDir, artifact), path.join(dir, artifact));
  }
  mutate(dir);
  return dir;
}

// 1. A same-length tamper trips the SHA-256 seal.
{
  const dir = tamperedCopy((d) => {
    const file = path.join(d, "units/ja.json");
    const text = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, text.replace('"locale":"ja"', '"locale":"jX"'));
  });
  const tamperedServer = await serveDir(dir);
  const tamperedLoader = await WasmCldrLoader.create({ wasm: mod, baseUrl: tamperedServer.url });
  await assert.rejects(
    () => tamperedLoader.load(["ja"], ["units"]),
    (error: unknown) =>
      error instanceof CldrSealError && /checksum mismatch for "units\/ja\.json"/.test(error.message),
    "a tampered artifact is a checksum mismatch, loudly",
  );
  assert.strictEqual(tamperedLoader.has("units/ja.json"), false, "the tampered artifact is not registered");
  checks += 3;
  await tamperedServer.close();
}

// 2. A truncated artifact trips the byte-length check.
{
  const dir = tamperedCopy((d) => {
    const file = path.join(d, "units/en.json");
    const text = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, text.slice(0, 10));
  });
  const tamperedServer = await serveDir(dir);
  const tamperedLoader = await WasmCldrLoader.create({ wasm: mod, baseUrl: tamperedServer.url });
  await assert.rejects(
    () => tamperedLoader.addArtifact("units/en.json"),
    (error: unknown) => error instanceof CldrSealError && /size mismatch for "units\/en\.json"/.test(error.message),
    "a truncated artifact is a size mismatch, loudly",
  );
  checks += 1;
  await tamperedServer.close();
}

// 3. A missing artifact is an HTTP failure raised as CldrSealError.
{
  const dir = tamperedCopy((d) => {
    fs.unlinkSync(path.join(d, "units/ja.json"));
  });
  const tamperedServer = await serveDir(dir);
  const tamperedLoader = await WasmCldrLoader.create({ wasm: mod, baseUrl: tamperedServer.url });
  await assert.rejects(
    () => tamperedLoader.addArtifact("units/ja.json"),
    (error: unknown) => error instanceof CldrSealError && /HTTP 404/.test(error.message),
    "a missing artifact is a loud HTTP failure",
  );
  checks += 1;
  await tamperedServer.close();
}

// 4. An artifact the manifest does not list is refused.
{
  const freshLoader = await WasmCldrLoader.create({ wasm: mod, baseUrl: server.url });
  await assert.rejects(
    () => freshLoader.addArtifact("units/xx.json"),
    (error: unknown) => error instanceof CldrSealError && /not in the package manifest/.test(error.message),
    "an artifact outside the manifest is refused",
  );
  await assert.rejects(
    () => freshLoader.load(["en"], ["no-such-family"]),
    /unknown CLDR family "no-such-family"/,
    "an unknown family is refused",
  );
  checks += 2;

  // With verify: false the loader trusts the core's own seal check: the
  // core still refuses a tampered artifact on read.
  const dir = tamperedCopy((d) => {
    const file = path.join(d, "units/en.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"locale":"en"', '"locale":"eX"'));
  });
  const tamperedServer = await serveDir(dir);
  const trusting = await WasmCldrLoader.create({
    wasm: mod,
    baseUrl: tamperedServer.url,
    verify: false,
  });
  await trusting.addArtifact("units/en.json");
  assert.strictEqual(trusting.has("units/en.json"), true);
  assert.throws(
    () => mod.unit_name("length-kilometer", "en", "long"),
    /checksum mismatch/,
    "the core's own seal check refuses the tampered artifact when the loader's check is off",
  );
  checks += 2;
  await tamperedServer.close();
}

// Restore the main subset for the final sanity check.
const restored = await WasmCldrLoader.create({ wasm: mod, baseUrl: server.url });
await restored.load(ORACLE_LOCALES, Object.keys(CLDR_FAMILIES));
same("the restored loader serves the subset", mod.plural_category("1", "ru"), "one");
same(
  "the restored loader: units",
  mod.unit_name("length-kilometer", "ja", "long"),
  Rhoella.unitName("length-kilometer", "ja", "long"),
);

// ------------------------------------------ segmentation, transforms, unit conversion
// The three newer surfaces (rhoella/rhoella#442, #445) over the same wasm
// text seam: replayed against the Ruby-reference oracles and compared with
// the pure-TS reader over the same subset.
{
  const seg = oracle("segmentation-oracle.json");
  const segPure: Record<string, (text: string, locale: string | null) => number[]> = {
    grapheme: Rhoella.graphemeBoundaries,
    word: Rhoella.wordBoundaries,
    sentence: Rhoella.sentenceBoundaries,
    line: Rhoella.lineBreakOpportunities,
  };
  const segWasm: Record<string, (text: string, locale: string | null) => unknown> = {
    grapheme: (text, locale) => mod.grapheme_boundaries(text, locale),
    word: (text, locale) => mod.word_boundaries(text, locale),
    sentence: (text, locale) => mod.sentence_boundaries(text, locale),
    line: (text, locale) => mod.line_break_opportunities(text, locale),
  };
  for (const c of seg.cases) {
    const kind: string = c.kind;
    if (kind.endsWith("_segments")) {
      const base = kind.slice(0, -"_segments".length);
      const label = `segment ${base} ${JSON.stringify(c.text).slice(0, 40)}${c.locale ? "/" + c.locale : ""}`;
      same(`${label} (oracle)`, mod.segment(c.text, base, c.locale), c.want);
      same(`${label} (pure)`, mod.segment(c.text, base, c.locale), Rhoella.segment(c.text, base, c.locale));
    } else {
      const label = `${kind} ${JSON.stringify(c.text).slice(0, 40)}${c.locale ? "/" + c.locale : ""}`;
      same(`${label} (oracle)`, segWasm[kind]!(c.text, c.locale), c.want);
      same(`${label} (pure)`, segWasm[kind]!(c.text, c.locale), segPure[kind]!(c.text, c.locale));
    }
  }
  assert.throws(() => mod.segment("x", "nope"), /CldrError/);
  checks += 1;

  const tr = oracle("transforms-oracle.json");
  const catalogue = mod.transforms();
  same("transforms catalogue", catalogue, Rhoella.transforms());
  assert.strictEqual(catalogue.length, 380);
  const supported = (catalogue as Array<{ id: string; supported: boolean }>)
    .filter((t) => t.supported)
    .map((t) => t.id);
  assert.deepStrictEqual(supported, tr.supported, "the 285-id supported list");
  checks += 2;
  for (const l of tr.lookups) {
    same(`transform_lookup ${l.id} (oracle)`, mod.transform_lookup(l.id), l.want);
    same(`transform_lookup ${l.id} (pure)`, mod.transform_lookup(l.id), Rhoella.transformLookup(l.id));
  }
  for (const c of tr.cases) {
    same(`transliterate ${c.id} (oracle)`, mod.transliterate(c.text, c.id), c.want);
    same(`transliterate ${c.id} (pure)`, mod.transliterate(c.text, c.id), Rhoella.transliterate(c.text, c.id));
  }
  const errorKind = (call: () => unknown): string => {
    try {
      call();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      const match = /^([A-Za-z]+Error): /.exec(text);
      return match ? match[1]! : text;
    }
    return "NO ERROR";
  };
  const pureErrorName = (call: () => unknown): string => {
    try {
      call();
    } catch (error) {
      return error instanceof Error ? error.name : String(error);
    }
    return "NO ERROR";
  };
  for (const e of tr.errors) {
    assert.strictEqual(errorKind(() => mod.transliterate("x", e.id)), e.error, `transliterate ${e.id} (wasm error)`);
    assert.strictEqual(pureErrorName(() => Rhoella.transliterate("x", e.id)), e.error, `transliterate ${e.id} (pure error)`);
    checks += 2;
  }

  const uc = oracle("unit-conversion-oracle.json");
  for (const c of uc.cases) {
    if (c.kind === "convert") {
      same(`convert_unit ${c.from}->${c.to} (oracle)`, mod.convert_unit(c.value, c.from, c.to), c.want);
      same(
        `convert_unit ${c.from}->${c.to} (pure)`,
        mod.convert_unit(c.value, c.from, c.to),
        Rhoella.convertUnit(c.value, c.from, c.to),
      );
    } else if (c.kind === "parts") {
      same(`convert_unit_to_parts ${c.from}->${JSON.stringify(c.to)} (oracle)`, mod.convert_unit_to_parts(c.value, c.from, c.to), c.want);
      same(
        `convert_unit_to_parts ${c.from}->${JSON.stringify(c.to)} (pure)`,
        mod.convert_unit_to_parts(c.value, c.from, c.to),
        Rhoella.convertUnitToParts(c.value, c.from, c.to),
      );
    } else if (c.kind === "preferred") {
      const label = `convert_unit_to_preferred ${c.value} ${c.from} ${c.locale}/${c.usage}`;
      const opts = { locale: c.locale, usage: c.usage };
      same(`${label} (oracle)`, mod.convert_unit_to_preferred(c.value, c.from, c.locale, c.usage), c.want);
      same(`${label} (pure)`, mod.convert_unit_to_preferred(c.value, c.from, c.locale, c.usage), Rhoella.convertUnitToPreferred(c.value, c.from, opts));
    } else if (c.kind === "quantity") {
      same(`unit_quantity ${c.unit} (oracle)`, mod.unit_quantity(c.unit), c.want);
      same(`unit_quantity ${c.unit} (pure)`, mod.unit_quantity(c.unit), Rhoella.unitQuantity(c.unit));
    }
  }
  const errorKinds: Record<string, { wasm: string; pure: string }> = {
    Error: { wasm: "UnitConversionError", pure: "UnitConversionError" },
    ArgumentError: { wasm: "ArgumentError", pure: "RangeError" },
  };
  for (const e of uc.errors) {
    const expected = errorKinds[e.error] ?? { wasm: e.error, pure: e.error };
    const args = (e.args as unknown[]).slice();
    // The two Beaufort error cases exercise a negative force/speed: the
    // oracle records the magnitude in `args` but the Ruby generator
    // called convert_unit(-10, …) (the same quirk test_unit_conversion.ts
    // handles).
    if (e.error === "Error" && (args[1] === "beaufort" || args[2] === "beaufort")) {
      args[0] = "-10";
    }
    if (e.call === "convert") {
      const [value, from, to] = args as [string, string, string];
      assert.strictEqual(errorKind(() => mod.convert_unit(value, from, to)), expected.wasm, `convert error ${JSON.stringify(args)}`);
      assert.strictEqual(pureErrorName(() => Rhoella.convertUnit(value, from, to)), expected.pure, `convert pure error ${JSON.stringify(args)}`);
    } else if (e.call === "parts") {
      const [value, from, to] = args as [string, string, string | string[]];
      assert.strictEqual(errorKind(() => mod.convert_unit_to_parts(value, from, to)), expected.wasm, `parts error ${JSON.stringify(args)}`);
      assert.strictEqual(pureErrorName(() => Rhoella.convertUnitToParts(value, from, to)), expected.pure, `parts pure error ${JSON.stringify(args)}`);
    } else if (e.call === "preferred") {
      const [value, from, locale] = args as [string, string, string];
      assert.strictEqual(errorKind(() => mod.convert_unit_to_preferred(value, from, locale)), expected.wasm, `preferred error ${JSON.stringify(args)}`);
      assert.strictEqual(
        pureErrorName(() => Rhoella.convertUnitToPreferred(value, from, { locale })),
        expected.pure,
        `preferred pure error ${JSON.stringify(args)}`,
      );
    } else {
      throw new Error(`unexpected error call ${e.call}`);
    }
    checks += 2;
  }
}

// ------------------------------------------ case mapping, catalog workflow, supplementary register
// The adjacent-use-case surfaces (rhoella/rhoella#495): the Unicode
// 18.0.0 case mapping, the catalog QA/diff/pseudo-localization toolkit
// and the CLDR supplementary register — replayed against the reference
// oracles and compared with the pure-TS reader over the same subset.
{
  const fromCps = (cps: number[]): string => String.fromCodePoint(...cps);
  const toCps = (text: string): number[] => {
    const out: number[] = [];
    for (const ch of text) out.push(ch.codePointAt(0) as number);
    return out;
  };
  const cm = oracle("case-oracle.json") as {
    cases: Array<{ locale: string; type: string; input: number[]; output: number[] }>;
  };
  for (const c of cm.cases) {
    const locale = c.locale === "und" ? null : c.locale;
    const text = fromCps(c.input);
    const label = `case_map ${c.type} ${c.locale} ${JSON.stringify(text).slice(0, 30)}`;
    const got = mod.case_map(text, locale, c.type) as string;
    assert.deepStrictEqual(toCps(got), c.output, `${label} (oracle)`);
    assert.strictEqual(got, Rhoella.caseMap(text, locale, c.type), `${label} (pure)`);
    checks += 1;
  }
  assert.throws(() => mod.case_map("a", null, "swap"), /ArgumentError/);
  checks += 1;

  const wf = oracle("catalog-workflow-oracle.json") as {
    qa: Array<{
      name: string;
      source_locale: string;
      target_locale: string;
      source: string;
      target: string;
      findings: unknown[];
    }>;
    diff: Array<{ name: string; old: string; new: string; changes: unknown[] }>;
    pseudo: Array<{ input: string; output: string }>;
  };
  for (const c of wf.qa) {
    const got = mod.qa_catalog(c.source, c.target, c.source_locale, c.target_locale);
    same(`qa_catalog ${c.name} (oracle)`, got, c.findings);
    same(
      `qa_catalog ${c.name} (pure)`,
      got,
      Rhoella.qaCatalog(c.source, c.target, c.source_locale, c.target_locale),
    );
  }
  for (const c of wf.diff) {
    const got = mod.diff_catalog(c.old, c.new);
    same(`diff_catalog ${c.name} (oracle)`, got, c.changes);
    same(`diff_catalog ${c.name} (pure)`, got, Rhoella.diffCatalog(c.old, c.new));
  }
  for (const c of wf.pseudo) {
    const got = mod.pseudo_localize(c.input);
    same(`pseudo_localize ${JSON.stringify(c.input)} (oracle)`, got, c.output);
    same(`pseudo_localize ${JSON.stringify(c.input)} (pure)`, got, Rhoella.pseudoLocalize(c.input));
  }

  const reg = oracle("supplementary-register-oracle.json") as {
    cases: Array<{ surface: string; arg: string; want: unknown }>;
  };
  const regWasm: Record<string, (arg: string) => unknown> = {
    script_metadata: (arg) => mod.script_metadata(arg),
    territory_info: (arg) => mod.territory_info(arg),
    primary_zone: (arg) => mod.primary_zone(arg),
    calendar_data: (arg) => mod.calendar_data(arg),
    code_mappings: (arg) => mod.code_mappings(arg),
    language_group: (arg) => mod.language_group(arg),
    language_groups: (arg) => mod.language_groups(arg),
  };
  const regPure: Record<string, (arg: string) => unknown> = {
    script_metadata: Rhoella.scriptMetadata,
    territory_info: Rhoella.territoryInfo,
    primary_zone: Rhoella.primaryZone,
    calendar_data: Rhoella.calendarData,
    code_mappings: Rhoella.codeMappings,
    language_group: Rhoella.languageGroup,
    language_groups: Rhoella.languageGroups,
  };
  for (const c of reg.cases) {
    const label = `${c.surface}(${JSON.stringify(c.arg)})`;
    const got = regWasm[c.surface]!(c.arg);
    same(`${label} (oracle)`, got, c.want);
    same(`${label} (pure)`, got, regPure[c.surface]!(c.arg));
  }
}

await server.close();

console.log(
  `wasm CLDR parity (${where}): ${checks} checks match the pure-TS reader and the oracles — ` +
    `${loadedPaths.length} artifacts over ${ORACLE_LOCALES.length} locales, ${Object.keys(CLDR_FAMILIES).length} families`,
);
