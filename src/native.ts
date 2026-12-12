/**
 * The napi addon loader — token-free: no import.meta (the CJS build
 * bans the token under module CommonJS). Resolution order: the
 * installed package's self name (consumers), then the workspace repo
 * layout (the monorepo's own tests). Loads loud — never silently.
 */
import { createRequire } from "node:module";
import * as path from "node:path";

let cached: Record<string, unknown> | null = null;

/** The addon's method names for the CLDR surfaces whose host exports
 * route native (index.ts looks these up by these names). The napi
 * macro renames snake_case to camelCase, so the name and the guard
 * can drift apart — and a drifted guard misses, silently running the
 * pure reader (the 0.3.15 units routing defect). The parity test
 * asserts each is a function on the built addon. */
export const NATIVE_CLDR_METHODS = {
  delimiters: "cldrDelimiters",
  rbnfRulesets: "cldrRbnfRulesets",
  unitName: "cldrUnitName",
  unitPattern: "cldrUnitPattern",
  unitCompoundPattern: "cldrUnitCompoundPattern",
} as const;

export function loadNapiAddon(): Record<string, unknown> {
  if (cached) return cached;
  const req = createRequire(process.cwd() + "/");
  const candidates: Array<() => string> = [
    () => path.join(path.dirname(req.resolve("rhoella/package.json")), "napi", "index.js"),
    () => path.join(process.cwd(), "napi", "index.js"),
  ];
  let last: unknown;
  for (const candidate of candidates) {
    try {
      const mod = req(candidate()) as { default?: unknown };
      cached = (mod.default ?? mod) as Record<string, unknown>;
      return cached;
    } catch (error) {
      last = error;
    }
  }
  throw new Error(
    "the rhoella native core is not built — run `npm run build:napi` " +
      `(load failed: ${last instanceof Error ? last.message : String(last)})`,
  );
}
