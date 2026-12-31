// Installed-package smoke for the native distribution (rhoella-ts#108),
// run from the repository root after a platform package has been built
// (scripts/build-platform-package.mjs --platform <key> --pack) and the
// TypeScript build is available (`npm run build`, or this script runs
// it). It packs the main tarball and, in scratch directories:
//
//   1. the pure fallback — the main tarball alone (optionalDependencies
//      omitted): the loader must fall back LOUDLY to the pure TypeScript
//      readers and collation must raise the loud error;
//   2. with --platform <key>: the native lane — the main tarball plus
//      the platform package tarball from dist-napi/<key>/: the loader
//      must resolve the installed platform package, the native outputs
//      must be byte-identical to the pure lane, and collation must work.
//
//   node scripts/smoke-napi-install.mjs --platform darwin-arm64
//   node scripts/smoke-napi-install.mjs --pure-only
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
let platform = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--platform") platform = args[++i];
  else if (args[i] === "--pure-only") platform = null;
  else throw new Error(`unknown argument ${JSON.stringify(args[i])}`);
}

function npm(npmArgs, cwd) {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npmCmd, npmArgs, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) throw new Error(`npm ${npmArgs.join(" ")} failed in ${cwd} (exit ${result.status})`);
}

function scratchDir(tag) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `rhoella-napi-${tag}-`));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: `rhoella-napi-smoke-${tag}`, private: true }, null, 2));
  copyFileSync(path.join(ROOT, "scripts", "smoke-napi.mjs"), path.join(dir, "smoke-napi.mjs"));
  return dir;
}

function node(argsList, cwd) {
  const result = spawnSync(process.execPath, argsList, { cwd, encoding: "utf8", env: process.env });
  if (result.status !== 0) {
    throw new Error(`node ${argsList.join(" ")} failed (exit ${result.status})\n${result.stdout}\n${result.stderr}`);
  }
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

const fixtures = path.join(ROOT, "fixtures", "cldr");
if (!existsSync(fixtures)) throw new Error(`the sealed CLDR fixture is missing: ${fixtures}`);
const root = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));

// The main tarball: the compiled dist + src (no browser/wasm rebuild
// needed for the loader smoke; npm pack --ignore-scripts skips prepack).
const packRoot = mkdtempSync(path.join(os.tmpdir(), "rhoella-napi-pack-"));
const scratchDirs = [packRoot];
try {
  if (!existsSync(path.join(ROOT, "dist", "index.js")) || !existsSync(path.join(ROOT, "dist", "node.js"))) {
    npm(["run", "build"], ROOT);
  }
  npm(["pack", "--ignore-scripts", "--silent", "--pack-destination", packRoot], ROOT);
  const mainTarball = path.join(packRoot, readdirSync(packRoot).find((name) => name.endsWith(".tgz")) ?? "");
  if (!existsSync(mainTarball)) throw new Error(`no main tarball was produced in ${packRoot}`);

  // 1. The pure fallback: the main tarball alone (optionalDependencies omitted).
  const pureDir = scratchDir("pure");
  scratchDirs.push(pureDir);
  npm(["install", "--no-audit", "--no-fund", "--omit=optional", mainTarball], pureDir);
  node(["smoke-napi.mjs", "--fallback", "--cldr", fixtures], pureDir);

  // 2. The native lane: the main tarball + the platform package tarball.
  if (platform) {
    const stage = path.join(ROOT, "dist-napi", platform);
    if (!existsSync(stage)) throw new Error(`the platform staging dir is missing: ${stage} (build it first)`);
    const platformTarball = readdirSync(stage).find((name) => name.startsWith(`rhoella-${platform}-`) && name.endsWith(".tgz"));
    if (!platformTarball) throw new Error(`no rhoella-${platform}-*.tgz in ${stage} (pass --pack to build-platform-package.mjs)`);
    const nativeDir = scratchDir("native");
    scratchDirs.push(nativeDir);
    npm(["install", "--no-audit", "--no-fund", "--omit=optional", mainTarball], nativeDir);
    npm(["install", "--no-audit", "--no-fund", path.join(stage, platformTarball)], nativeDir);
    node(["smoke-napi.mjs", "--compare", "--cldr", fixtures], nativeDir);
    console.log(`napi install smoke: OK (rhoella@${root.version} pure fallback + ${platformTarball} native lane)`);
  } else {
    console.log(`napi install smoke: OK (rhoella@${root.version} pure fallback only)`);
  }
} finally {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true });
}
