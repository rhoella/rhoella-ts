/**
 * The number profile surface (docs/number-profiles/SPEC.md) — the
 * Rust core via napi (rhoella#31: one engine, four bindings). No
 * pure-TS implementation exists or will: the core IS the engine, so
 * byte-identity holds by construction. The addon loads through the
 * token-free loader in ./native.js; without it the surface fails LOUD
 * naming the build.
 */
import { loadNapiAddon } from "./native.js";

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
  const loaded = loadNapiAddon() as unknown as NativeCore;
  if (typeof loaded.renderNumber !== "function") {
    throw new Error(
      "the rhoella napi addon predates the number profile surface — rebuild with `npm run build:napi`",
    );
  }
  native = loaded;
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
