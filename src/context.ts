/**
 * The compiled CONTEXT layer (the Context architecture, owner ruling
 * 2026-12-23): context information is NOT shared unless explicitly
 * useful and safe. The values here are COMPILED FROM the read-only data
 * in ./data.js — an RBNF rule group is a parsed, linked object graph,
 * not content. Single-threaded JS makes one process-wide cache of
 * compiled objects safe to share, so this is an explicit layer with its
 * own reset rather than a scattered module `let`: `useCldrData` drops it
 * with the data it was compiled from. Per-call state never lives here.
 *
 * Collation comparators are not cached in this leg — the Rust core owns
 * them behind the napi / wasm boundary.
 */
import type { Group } from "./rbnf.js";

/** The compiled segmentation surface of a ruleset (rhoella/rhoella#442):
 * the boundary offsets and the segments of a text. */
export interface CompiledSegmentation {
  boundaries(text: string): number[];
  segments(text: string): string[];
}

export const Context = {
  /** Compiled RBNF rule groups, keyed `<locale>/<group>`. */
  groups: new Map<string, Group>(),

  /** Compiled segmentation rulesets, keyed `<kind>/<locale>` (the
   * empty locale part is the root chain). */
  segmentation: new Map<string, CompiledSegmentation>(),

  /** Unit-conversion memos (rhoella/rhoella#445): the evaluated factor
   * expressions, the sorted prefixes, the per-base dimension vectors
   * and the quantity / base-unit indexes — derived from
   * unit-conversion.json and dropped with the data. */
  unitConversion: new Map<string, unknown>(),

  /** Compiled CLDR transforms (rhoella/rhoella#445): the compiled rule
   * sets per `<transform>/<direction>`, the record index, the
   * case-insensitive alias table, the composed Unicode property
   * resolver and the kana composition maps. */
  transforms: new Map<string, unknown>(),

  /** The parsed Unicode 18.0.0 case-mapping tables (rhoella/rhoella#495,
   * #496): the integer-keyed simple / special / folding maps and the
   * Unicode property sets compiled once from casing.json +
   * unicode-properties.json and dropped with the data. */
  caseMap: new Map<string, unknown>(),

  /** Drop every compiled value: the data it was compiled from is gone,
   * so a surviving group would serve the previous source. */
  reset(): void {
    Context.groups.clear();
    Context.segmentation.clear();
    Context.unitConversion.clear();
    Context.transforms.clear();
    Context.caseMap.clear();
  },
};
