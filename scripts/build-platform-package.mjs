// Build one native platform package (rhoella-ts#108): the napi crate
// compiled for one platform, staged as the npm package
// `rhoella-<platform>` (package.json stamped with the root package
// version, `rhoella.<platform>.node`, README.md).
//
//   node scripts/build-platform-package.mjs                       # the host platform
//   node scripts/build-platform-package.mjs --platform linux-x64-gnu
//   node scripts/build-platform-package.mjs --target aarch64-unknown-linux-gnu
//   node scripts/build-platform-package.mjs --platform linux-arm64-musl --zig
//   node scripts/build-platform-package.mjs --platform linux-x64-gnu --out dist-napi --pack
//
// Options:
//   --platform <key>  one of scripts/napi-platforms.mjs (default: host)
//   --target <triple> the Rust target (default: the platform's triple)
//   --out <dir>       staging root (default: dist-napi); the package is
//                     written to <out>/<platform>/
//   --zig             link with zig (implied for the cross-linux entries)
//   --skip-build      reuse the .node already staged
//   --pack            run `npm pack` in the staging dir and print the tarball
//   --clean           empty the staging dir before building
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { PLATFORMS, binaryName, hostPlatform, packageName, platformByKey, platformByTriple } from "./napi-platforms.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const opts = { platform: null, target: null, out: "dist-napi", zig: false, skipBuild: false, pack: false, clean: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--platform") opts.platform = argv[++i];
    else if (arg === "--target") opts.target = argv[++i];
    else if (arg === "--out") opts.out = argv[++i];
    else if (arg === "--zig") opts.zig = true;
    else if (arg === "--skip-build") opts.skipBuild = true;
    else if (arg === "--pack") opts.pack = true;
    else if (arg === "--clean") opts.clean = true;
    else if (arg === "--list") {
      for (const p of PLATFORMS) {
        console.log(`${p.key}\t${p.triple}\t${p.runner}${p.zig ? "\tzig" : ""}`);
      }
      process.exit(0);
    } else if (arg === "--help" || arg === "-h") {
      console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 24).join("\n"));
      process.exit(0);
    } else {
      throw new Error(`unknown argument ${JSON.stringify(arg)} (try --help)`);
    }
  }
  return opts;
}

function resolvePlatform(opts) {
  if (opts.platform) return platformByKey(opts.platform);
  if (opts.target) return platformByTriple(opts.target);
  const host = hostPlatform();
  if (!host) {
    throw new Error(
      `the host ${process.platform}/${process.arch} is not in the native matrix — pass --platform <key> or --target <triple>`,
    );
  }
  // A linux host can be musl (Alpine): detect it the way napi-rs does.
  if (host.os === "linux") {
    const report = typeof process.report?.getReport === "function" ? process.report.getReport() : null;
    const musl = !report?.header?.glibcVersionRuntime;
    return platformByTriple(host.triple.replace(/-gnu$/, musl ? "-musl" : "-gnu"));
  }
  return host;
}

function napiCliPath() {
  const req = createRequire(import.meta.url);
  try {
    return req.resolve("@napi-rs/cli/scripts/index.js");
  } catch {
    return path.join(ROOT, "node_modules", "@napi-rs/cli", "scripts", "index.js");
  }
}

function readmeFor(platform) {
  const osLabel = { linux: "Linux", darwin: "macOS", win32: "Windows" }[platform.os];
  return `# ${packageName(platform.key)}

The rhoella native core (napi addon) for ${osLabel} ${platform.cpu}${platform.libc ? ` (${platform.libc})` : ""}.

This package is an \`optionalDependencies\` entry of the
[\`rhoella\`](https://www.npmjs.com/package/rhoella) package — install
\`rhoella\` instead of installing this package directly; npm picks the
one platform package that matches the host. The loader in \`rhoella\`
falls back to the pure TypeScript readers (with a warning) when the
package is absent.

Source: https://github.com/rhoella/rhoella-ts
`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const platform = resolvePlatform(opts);
  const target = opts.target ?? platform.triple;
  if (target !== platform.triple) {
    throw new Error(`--target ${target} does not match platform ${platform.key} (${platform.triple})`);
  }
  const stagingRoot = path.resolve(ROOT, opts.out);
  const staging = path.join(stagingRoot, platform.key);
  const binary = binaryName(platform.key);
  const root = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const templatePath = path.join(ROOT, "npm", platform.key, "package.json");
  const manifest = JSON.parse(readFileSync(templatePath, "utf8"));

  if (opts.clean && existsSync(staging)) rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });

  if (!opts.skipBuild) {
    const args = [
      napiCliPath(),
      "build",
      "--platform",
      "--release",
      "-p",
      "rhoella-napi",
      "--target",
      target,
      "--js",
      "false",
      ...(platform.zig || opts.zig ? ["--zig"] : []),
      path.relative(ROOT, staging) || ".",
    ];
    console.log(`build-platform-package: ${platform.key} (${target}${platform.zig || opts.zig ? ", zig" : ""})`);
    const result = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "inherit", env: process.env });
    if (result.status !== 0) {
      throw new Error(`napi build failed for ${platform.key} (exit ${result.status})`);
    }
  }

  const built = path.join(staging, `index.${platform.key}.node`);
  const finalBinary = path.join(staging, binary);
  if (existsSync(built) && built !== finalBinary) {
    renameSync(built, finalBinary);
  }
  if (!existsSync(finalBinary) || statSync(finalBinary).size === 0) {
    throw new Error(`the ${platform.key} build produced no ${binary} in ${staging}`);
  }

  manifest.version = root.version;
  writeFileSync(path.join(staging, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  writeFileSync(path.join(staging, "README.md"), readmeFor(platform));

  const size = statSync(finalBinary).size;
  console.log(
    `platform package: ${packageName(platform.key)}@${manifest.version} — ${boundary(staging)} (${binary}, ${size} bytes)`,
  );

  if (opts.pack) {
    runNpm(["pack", "--silent"], staging);
    const tarballs = readdirSync(staging).filter((name) => name.endsWith(".tgz"));
    if (tarballs.length !== 1) {
      throw new Error(`expected one tarball in ${staging}, found ${JSON.stringify(tarballs)}`);
    }
    console.log(`tarball: ${path.join(staging, tarballs[0])}`);
  }
}

function runNpm(args, cwd) {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npm, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) {
    throw new Error(`npm ${args.join(" ")} failed (exit ${result.status})`);
  }
}

function boundary(dir) {
  return path.relative(ROOT, dir) || ".";
}

main();
