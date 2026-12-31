// Release gate for the main npm package (rhoella-ts#108): the native
// platform packages (rhoella-<platform>) must be on the registry for
// the version being published BEFORE `rhoella` itself is published —
// release-napi.yml publishes them. A missing platform package is not
// fatal at install (npm skips optionalDependencies that cannot be
// resolved; the loader then falls back to the pure TypeScript readers
// loudly), so `--allow-missing` downgrades the gate to a warning.
//
//   node scripts/check-platform-packages.mjs [--allow-missing]
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const allowMissing = process.argv.includes("--allow-missing");
const root = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const version = root.version;
const packages = Object.keys(root.optionalDependencies ?? {});
const registry = (process.env.npm_config_registry ?? "https://registry.npmjs.org/").replace(/\/+$/, "");

const missing = [];
for (const name of packages) {
  const wanted = root.optionalDependencies[name];
  const url = `${registry}/${encodeURIComponent(name)}/${encodeURIComponent(wanted)}`;
  let found = false;
  try {
    const response = await fetch(url, { headers: { accept: "application/json" } });
    found = response.ok;
    if (response.ok) await response.arrayBuffer();
  } catch (error) {
    console.error(`check-platform-packages: ${name}@${wanted}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!found) missing.push(`${name}@${wanted}`);
  console.log(`${found ? "ok     " : "MISSING"} ${name}@${wanted}`);
}

if (missing.length > 0) {
  const advice =
    `the native platform packages for ${version} are not all on the registry: ${missing.join(", ")}\n` +
    `dispatch the release-napi.yml workflow first (it builds and publishes the ${packages.length} platform packages for ${version}), ` +
    `then release.yml; or re-dispatch release.yml with allow_missing_platforms=true to publish without them (npm skips unresolved optionalDependencies and the loader falls back to the pure TypeScript readers).`;
  if (allowMissing) {
    console.warn(`check-platform-packages: WARNING — ${advice}`);
  } else {
    console.error(`check-platform-packages: ${advice}`);
    process.exit(1);
  }
} else if (packages.length === 0) {
  console.log("check-platform-packages: no optionalDependencies declared");
} else {
  console.log(`check-platform-packages: ok — ${packages.length} platform packages for ${version} are on the registry`);
}
