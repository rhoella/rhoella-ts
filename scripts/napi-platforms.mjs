// The native addon distribution matrix (rhoella-ts#108): the single
// source of truth for the eight per-platform npm packages
// (`rhoella-<platform>`, the optionalDependencies of the `rhoella`
// package), their Rust targets, the GitHub runner that builds each
// one natively, and the os/cpu/libc fields npm uses to install only
// the package that matches the host.
//
// The generated napi-rs loader (`napi/index.js`) requires exactly
// `rhoella-<platform>` for each of these platforms, and the platform
// packages' manifests live in `npm/<platform>/package.json` (their
// versions are kept in sync with the root package.json by
// scripts/sync-napi-version.mjs).

export const PLATFORMS = [
  {
    key: "linux-x64-gnu",
    triple: "x86_64-unknown-linux-gnu",
    os: "linux",
    cpu: "x64",
    libc: "glibc",
    runner: "ubuntu-latest",
    zig: false,
  },
  {
    key: "linux-x64-musl",
    triple: "x86_64-unknown-linux-musl",
    os: "linux",
    cpu: "x64",
    libc: "musl",
    runner: "ubuntu-latest",
    zig: true,
  },
  {
    key: "linux-arm64-gnu",
    triple: "aarch64-unknown-linux-gnu",
    os: "linux",
    cpu: "arm64",
    libc: "glibc",
    runner: "ubuntu-latest",
    zig: true,
  },
  {
    key: "linux-arm64-musl",
    triple: "aarch64-unknown-linux-musl",
    os: "linux",
    cpu: "arm64",
    libc: "musl",
    runner: "ubuntu-latest",
    zig: true,
  },
  {
    key: "darwin-x64",
    triple: "x86_64-apple-darwin",
    os: "darwin",
    cpu: "x64",
    libc: null,
    runner: "macos-15-intel",
    zig: false,
  },
  {
    key: "darwin-arm64",
    triple: "aarch64-apple-darwin",
    os: "darwin",
    cpu: "arm64",
    libc: null,
    runner: "macos-15",
    zig: false,
  },
  {
    key: "win32-x64-msvc",
    triple: "x86_64-pc-windows-msvc",
    os: "win32",
    cpu: "x64",
    libc: null,
    runner: "windows-latest",
    zig: false,
  },
  {
    key: "win32-arm64-msvc",
    triple: "aarch64-pc-windows-msvc",
    os: "win32",
    cpu: "arm64",
    libc: null,
    runner: "windows-11-arm",
    zig: false,
  },
];

/** The npm package name of the native binding for a platform key. */
export function packageName(key) {
  return `rhoella-${key}`;
}

/** The `.node` file name inside the platform package (its `main`). */
export function binaryName(key) {
  return `rhoella.${key}.node`;
}

export function platformByKey(key) {
  const found = PLATFORMS.find((p) => p.key === key);
  if (!found) {
    throw new Error(`unknown platform ${JSON.stringify(key)} (known: ${PLATFORMS.map((p) => p.key).join(", ")})`);
  }
  return found;
}

export function platformByTriple(triple) {
  const found = PLATFORMS.find((p) => p.triple === triple);
  if (!found) {
    throw new Error(`unknown Rust target ${JSON.stringify(triple)} (known: ${PLATFORMS.map((p) => p.triple).join(", ")})`);
  }
  return found;
}

function archName(arch) {
  if (arch === "x64") return "x86_64";
  if (arch === "arm64") return "aarch64";
  return arch;
}

/** The Rust triple of the host (musl detected like napi-rs does). */
export function hostTriple(platform = process.platform, arch = process.arch, musl = null) {
  if (platform === "linux") {
    let isMusl = musl;
    if (isMusl === null) {
      const report = typeof process.report?.getReport === "function" ? process.report.getReport() : null;
      isMusl = !report?.header?.glibcVersionRuntime;
    }
    return `${archName(arch)}-unknown-linux-${isMusl ? "musl" : "gnu"}`;
  }
  if (platform === "darwin") return `${archName(arch)}-apple-darwin`;
  if (platform === "win32") return `${archName(arch)}-pc-windows-msvc`;
  return `${archName(arch)}-${platform}`;
}

/** The host's platform entry, or null when the host is outside the matrix. */
export function hostPlatform(platform = process.platform, arch = process.arch, musl = null) {
  const target = hostTriple(platform, arch, musl);
  return PLATFORMS.find((p) => p.triple === target) ?? null;
}
