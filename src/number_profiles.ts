/**
 * The number profile surface (docs/number-profiles/SPEC.md) — the
 * Rust core via napi (rhoella#31: one engine, four bindings). No
 * pure-TS implementation exists or will: the core IS the engine, so
 * byte-identity holds by construction. The addon loads through the
 * token-free loader in ./native.js; without it the surface fails LOUD
 * naming the build.
 *
 * DEPRECATED (rhoella#36): number rendering lives in plurimath; rhoella
 * keeps the CLDR number config (numberFormat). Removed in a later release.
 */
import { loadNapiAddon } from "./native.js";

const DEPRECATION_NOTICE =
  "rhoella: %s is deprecated (rhoella#36) — numbers render in plurimath; " +
  "rhoella keeps the CLDR number config (numberFormat). It will be removed in a later release.";

function warnDeprecated(surface: string): void {
  console.warn(DEPRECATION_NOTICE.replace("%s", surface));
}

interface NativeCore {
  renderNumber(
    value: string,
    profile: string,
    format: string | null,
    lang: string,
  ): string;
  renderNumberDelta(
    value: string,
    profile: string,
    format: string | null,
    lang: string | null,
    deltaYaml: string,
  ): string;
  setProfilesDataDir(path: string): void;
}

let native: NativeCore | null = null;

function loadNative(): NativeCore {
  if (native) return native;
  const loaded = loadNapiAddon() as unknown as NativeCore;
  if (typeof loaded.renderNumberDelta !== "function") {
    throw new Error(
      "the rhoella napi addon predates the number profile surface — rebuild with `npm run build:napi`",
    );
  }
  native = loaded;
  return native;
}

/**
 * Render a number under a profile with an INLINE format delta (a plain
 * object) merged over the resolved chain — the runtime-caller seam
 * (plurimath#652). The delta serializes to YAML for the core.
 */
export function renderNumberDelta(
  value: string,
  options: RenderNumberOptions & { delta: Record<string, unknown> },
): string {
  warnDeprecated("renderNumberDelta");
  const { delta, ...rest } = options;
  return loadNative().renderNumberDelta(
    value,
    rest.profile ?? "base",
    rest.format ?? null,
    rest.lang ?? "en",
    toYaml(delta),
  );
}

/**
 * A minimal YAML emitter for the delta shape (nested maps of
 * string / number / boolean / null) — no dependency; JSON quoting keeps
 * glyph values intact.
 */
function toYaml(value: unknown, indent = ""): string {
  if (value === null) return "null";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    return entries
      .map(([k, v]) => {
        if (v !== null && typeof v === "object" && Object.keys(v).length > 0) {
          return `${indent}${k}:\n${toYaml(v, `${indent}  `)}`;
        }
        return `${indent}${k}: ${toYaml(v)}`;
      })
      .join("\n");
  }
  if (typeof value === "string") return JSON.stringify(value);
  return String(value);
}

/** Point the core's profile loader at a profile directory. Deprecated (rhoella#36). */
export function setProfilesDataDir(path: string): void {
  warnDeprecated("setProfilesDataDir");
  loadNative().setProfilesDataDir(path);
}

export interface RenderNumberOptions {
  profile?: string;
  format?: string;
  lang?: string;
}

/** Render a number under a profile: the audited metanorma vocabulary
 * (rhoella#30), computed by the Rust core. Deprecated (rhoella#36). */
export function renderNumber(value: string, opts: RenderNumberOptions = {}): string {
  warnDeprecated("renderNumber");
  const n = loadNative();
  return n.renderNumber(
    value,
    opts.profile ?? "base",
    opts.format ?? null,
    opts.lang ?? "en",
  );
}
