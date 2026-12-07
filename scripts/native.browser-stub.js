/**
 * The browser stub for the napi loader (see scripts/build-browser.mjs):
 * same contract as src/native.ts's real loader without a built addon —
 * throws, and every call site falls back to the pure engine. Never
 * silently: the message says what a host would need.
 */
export function loadNapiAddon(): Record<string, unknown> {
  throw new Error(
    "the rhoella native core is not available in browsers — the pure engine resolves",
  );
}
