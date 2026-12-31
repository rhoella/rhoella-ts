/**
 * The browser stub for the napi loader (see scripts/build-browser.mjs):
 * same contract as src/native.ts's real loader without a built addon —
 * throws, and every call site falls back to the pure engine. Never
 * silently: the message says what a host would need.
 */
const MESSAGE =
  "the rhoella native core is not available in browsers — the pure engine resolves";

export function loadNapiAddon(): Record<string, unknown> {
  throw new Error(MESSAGE);
}

export function napiPlatformKey(): string | null {
  return null;
}

export function napiPlatformPackage(): string | null {
  return null;
}

export function napiStatus(): {
  available: boolean;
  platform: string | null;
  package: string | null;
  path: string | null;
  error: string | null;
} {
  return {
    available: false,
    platform: null,
    package: null,
    path: null,
    error: MESSAGE,
  };
}

export function warnNativeFallback(): void {
  // The browser bundle is pure by construction — nothing to warn about.
}

export function resetNapiLoaderState(): void {}
