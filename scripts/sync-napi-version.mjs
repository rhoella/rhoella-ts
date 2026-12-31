// Keep the native distribution's three version declarations in sync
// with the root package version (rhoella-ts#108): the eight platform
// package manifests under npm/<platform>/package.json and the root
// package.json `optionalDependencies` (rhoella-<platform>: <version>).
//
//   node scripts/sync-napi-version.mjs          rewrite the manifests
//   node scripts/sync-napi-version.mjs --check  fail on drift (CI gate)
import { readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { PLATFORMS, packageName } from "./napi-platforms.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const check = process.argv.includes("--check");

const rootPath = path.join(ROOT, "package.json");
const root = JSON.parse(readFileSync(rootPath, "utf8"));
const version = root.version;
const problems = [];

const nextOptional = {};
for (const p of PLATFORMS) {
  nextOptional[packageName(p.key)] = version;
}
const currentOptional = root.optionalDependencies ?? {};
const optionalDrift =
  JSON.stringify(currentOptional) !== JSON.stringify(nextOptional);

for (const p of PLATFORMS) {
  const name = packageName(p.key);
  const manifestPath = path.join(ROOT, "npm", p.key, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.name !== name) {
    problems.push(`npm/${p.key}/package.json: name is ${JSON.stringify(manifest.name)}, expected ${JSON.stringify(name)}`);
  }
  if (manifest.version !== version) {
    problems.push(`npm/${p.key}/package.json: version is ${manifest.version}, expected ${version} (the root package version)`);
    if (!check) {
      manifest.version = version;
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    }
  }
}

if (optionalDrift) {
  problems.push(
    `package.json: optionalDependencies ${JSON.stringify(currentOptional)} != ${JSON.stringify(nextOptional)}`,
  );
  if (!check) {
    root.optionalDependencies = nextOptional;
    writeFileSync(rootPath, JSON.stringify(root, null, 2) + "\n");
  }
}

if (check) {
  if (problems.length > 0) {
    console.error("napi version drift:");
    for (const problem of problems) console.error(`  ${problem}`);
    console.error("run `node scripts/sync-napi-version.mjs` and commit the result");
    process.exit(1);
  }
  console.log(`napi versions: ok (${version}, ${PLATFORMS.length} platform packages + optionalDependencies)`);
} else {
  console.log(
    `napi versions: synced to ${version}` +
      (problems.length > 0 ? ` (${problems.length} file(s) updated)` : " (no changes)"),
  );
}
