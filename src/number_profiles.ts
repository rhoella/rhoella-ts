/**
 * The number profile surface (docs/number-profiles/SPEC.md) — the
 * Rust core via napi (rhoella#31: one engine, four bindings). No
 * pure-TS implementation exists or will: the core IS the engine, so
 * byte-identity holds by construction. The addon loads from napi/
 * (built by `npm run build:napi`); without it the surface fails LOUD
 * naming the build.
 */
import { createRequire } from "node:module";

interface NativeCore {
  renderNumber(
    value: string,
    profile: string,
    format: string | null,
    lang: string,
  ): string;
  setProfilesDataDir(path: string): void;
}

let native: NativeCore | null = null;

function loadNative(): NativeCore {
  if (native) return native;
  try {
    const req = createRequire(import.meta.url);
    // the napi build's generated loader (napi/index.js) picks the
    // platform binary
    native = req("../napi/index.js").default ?? req("../napi/index.js");
    if (!native.renderNumber && native.renderNumber) native = native;
    const mod = req("../napi/index.js");
    native = (mod.default ?? mod) as NativeCore;
  } catch {
    throw new Error(
      "the rhoella native core is not built — run `npm run build:napi`",
    );
  }
  return native;
}

/** Point the core's profile loader at a profile directory. */
export function setProfilesDataDir(path: string): void {
  loadNative().setProfilesDataDir(path);
}

export interface RenderNumberOptions {
  profile?: string;
  format?: string;
  lang?: string;
}

/** Render a number under a profile: the audited metanorma vocabulary
 * (rhoella#30), computed by the Rust core. */
export function renderNumber(value: string, opts: RenderNumberOptions = {}): string {
  const n = loadNative();
  return n.renderNumber(
    value,
    opts.profile ?? "base",
    opts.format ?? null,
    opts.lang ?? "en",
  );
}
