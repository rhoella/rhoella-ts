#!/usr/bin/env node
/*
 * build-cldr-subset.mjs — build a small, sealed, locale-subset CLDR
 * package for a browser demo from a full sealed rhoella-cldr package
 * (rhoella/rhoella-ts#109).
 *
 * The browser loader (rhoella/wasm-cldr) fetches only the artifacts a
 * page asks for; a demo page ships a subset — the root singletons and
 * the per-locale family artifacts for a handful of locales — instead of
 * the full 87 MiB package. The subset is a sealed package of its own:
 * the same artifact bytes, a manifest listing only the included
 * artifacts with their SHA-256 seals and byte lengths, and the CLDR
 * release. The wasm seam reads the JSON artifacts (the full package's
 * baked binaries are not part of a subset).
 *
 * Usage:
 *   node scripts/build-cldr-subset.mjs \
 *     --source fixtures/cldr --out ../rhoella.github.io/public/cldr \
 *     --locales en,de,fr,ja,en-US \
 *     --families display-names,units,currencies,date-formats,date-fields,date-intervals,calendars,rbnf \
 *     --roots plural-rules.json,plural-ranges.json,list-patterns.json,number-symbols.json,week-data.json,locale-aliases.json,likely-subtags.json,language-matching.json,layout.json
 *
 *   --check   compare the output directory with what would be written,
 *             without writing (exit 1 on drift) — the CI gate for a
 *             committed subset.
 *
 * Every artifact is verified against the SOURCE manifest's seal before
 * it is copied; a mismatch refuses the build (the source package is
 * corrupt). Files already in --out are never deleted: the script only
 * writes the selected artifacts and the manifest.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The subset manifest for a selection: the exact root artifact paths
 * plus `<family>/<locale>.json` for every family × locale the source
 * manifest carries. Returns the manifest (sorted artifact paths) and the
 * requested paths the source package does not carry.
 */
export function buildSubsetManifest(sourceManifest, { locales, families = [], roots = [] }) {
  if (!sourceManifest || typeof sourceManifest !== "object") {
    throw new Error("the source manifest is not an object");
  }
  const artifacts = sourceManifest.artifacts;
  if (!artifacts || typeof artifacts !== "object") {
    throw new Error("the source manifest carries no artifacts map");
  }
  const selected = new Map();
  for (const path of roots) {
    const seal = artifacts[path];
    if (seal === undefined) {
      throw new Error(`root artifact ${JSON.stringify(path)} is not in the source manifest`);
    }
    selected.set(path, seal);
  }
  const missing = [];
  for (const family of families) {
    for (const locale of locales) {
      const path = `${family}/${locale}.json`;
      const seal = artifacts[path];
      if (seal === undefined) missing.push(path);
      else selected.set(path, seal);
    }
  }
  const subsetArtifacts = {};
  for (const path of [...selected.keys()].sort()) {
    const seal = selected.get(path);
    subsetArtifacts[path] =
      seal.bytes === undefined
        ? { sha256: seal.sha256 }
        : { sha256: seal.sha256, bytes: seal.bytes };
  }
  return {
    manifest: {
      cldr_release: sourceManifest.cldr_release,
      locales: [...locales],
      artifacts: subsetArtifacts,
    },
    missing,
  };
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Verify a source artifact against its seal; returns its raw bytes. */
function readSealedArtifact(sourceDir, path, seal) {
  const full = join(sourceDir, path);
  if (!existsSync(full)) {
    throw new Error(`the source package is missing ${JSON.stringify(path)} (listed in its manifest)`);
  }
  const bytes = readFileSync(full);
  if (seal.bytes !== undefined && bytes.length !== seal.bytes) {
    throw new Error(
      `the source package is corrupt: ${path} is ${bytes.length} bytes, the manifest seals ${seal.bytes}`,
    );
  }
  const actual = sha256Hex(bytes);
  if (actual !== seal.sha256) {
    throw new Error(
      `the source package is corrupt: ${path} hashes ${actual}, the manifest seals ${seal.sha256}`,
    );
  }
  return bytes;
}

/**
 * Build the subset: verify and copy every selected artifact, write the
 * subset manifest. With `check: true` nothing is written — the output
 * directory must already hold exactly the subset manifest and the
 * selected bytes (exit-style result `{ ok: false, drift }` otherwise).
 */
export function buildCldrSubset(options) {
  const source = resolve(options.source);
  const out = resolve(options.out);
  const sourceManifest = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"));
  const { manifest, missing } = buildSubsetManifest(sourceManifest, options);
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const artifacts = Object.entries(manifest.artifacts);
  let totalBytes = 0;
  const drift = [];
  for (const [path, seal] of artifacts) {
    const bytes = readSealedArtifact(source, path, seal);
    totalBytes += bytes.length;
    const target = join(out, path);
    if (options.check) {
      if (!existsSync(target)) {
        drift.push(`${path}: missing`);
        continue;
      }
      const current = readFileSync(target);
      if (current.length !== bytes.length || sha256Hex(current) !== seal.sha256) {
        drift.push(`${path}: differs from the source package`);
      }
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
  }
  const manifestTarget = join(out, "manifest.json");
  if (options.check) {
    if (!existsSync(manifestTarget)) drift.push("manifest.json: missing");
    else if (readFileSync(manifestTarget, "utf8") !== manifestText) {
      drift.push("manifest.json: differs from the built manifest");
    }
  } else {
    mkdirSync(out, { recursive: true });
    writeFileSync(manifestTarget, manifestText);
  }
  return {
    ok: drift.length === 0,
    manifest,
    missing,
    drift,
    totalBytes,
    artifactCount: artifacts.length,
    out,
    source,
  };
}

function parseList(value) {
  return value === undefined || value === ""
    ? []
    : value
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== "");
}

function parseArgs(argv) {
  const options = { source: "fixtures/cldr", out: null, locales: [], families: [], roots: [], check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      options.check = true;
      continue;
    }
    const next = argv[i + 1];
    if (arg === "--source" && next !== undefined) {
      options.source = next;
      i += 1;
    } else if (arg === "--out" && next !== undefined) {
      options.out = next;
      i += 1;
    } else if (arg === "--locales" && next !== undefined) {
      options.locales = parseList(next);
      i += 1;
    } else if (arg === "--families" && next !== undefined) {
      options.families = parseList(next);
      i += 1;
    } else if (arg === "--roots" && next !== undefined) {
      options.roots = parseList(next);
      i += 1;
    } else {
      throw new Error(`unknown argument ${JSON.stringify(arg)}`);
    }
  }
  if (options.out === null) throw new Error("--out DIR is required");
  if (options.locales.length === 0) throw new Error("--locales a,b,c is required");
  return options;
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = buildCldrSubset(options);
    for (const path of result.missing) {
      console.error(`note: the source package has no ${path} — skipped`);
    }
    if (options.check) {
      if (!result.ok) {
        for (const line of result.drift) console.error(`drift: ${line}`);
        console.error(`cldr subset: ${result.drift.length} drift(s) in ${result.out}`);
        process.exit(1);
      }
      console.log(
        `cldr subset: ${result.artifactCount} artifacts, ${result.totalBytes} bytes match ${result.out} (CLDR ${result.manifest.cldr_release})`,
      );
    } else {
      console.log(
        `cldr subset: ${result.artifactCount} artifacts, ${result.totalBytes} bytes → ${result.out} ` +
          `(CLDR ${result.manifest.cldr_release}, locales ${result.manifest.locales.join(", ")})`,
      );
    }
  } catch (error) {
    console.error(`build-cldr-subset: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
