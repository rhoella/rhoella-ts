/**
 * Unicode normalization (UAX #15) over the baked UCD 18.0.0 tables
 * (rhoella/rhoella#470) — the TypeScript port of the Ruby reference's
 * `normalize_cps` / `worker_nfd` / `worker_nfc` / `worker_nfkd` /
 * `worker_nfkc` (reference/ruby/rhoella/transforms.rb) and the Rust
 * core's `src/norm.rs`.
 *
 * The four forms NFC, NFD, NFKC and NFKD are deterministic and pinned
 * to UCD 18.0.0 — never `String.prototype.normalize`, whose Unicode
 * version follows the JavaScript engine:
 *
 * - the canonical decompositions (2,081) and canonical combining
 *   classes (1,002) are the generated constants of
 *   `src/normalization_data.ts` (`scripts/gen-normalization-data.mjs`
 *   from the reference's `collation_nfd.rb`, regenerated from UCD
 *   18.0.0 UnicodeData.txt);
 * - the compatibility decompositions (3,901 raw one-step entries) and
 *   the Full_Composition_Exclusion code points (1,120) are read from
 *   the sealed `normalization.json` artifact (rhoella-cldr 0.2.57)
 *   through `Cldr.normalization()` — so, like the reference, NFD needs
 *   no data at all while NFC/NFKC/NFKD require the sealed package
 *   (a missing package raises the loud CldrError).
 *
 * Derived tables (the code point → decomposition / class maps, the
 * composition pairs with the exclusions applied, the kana composition
 * map) are memos of the Context layer (`Context.transforms`), dropped
 * with the data they were compiled from.
 */
import { Cldr } from "./cldr.js";
import { Context } from "./context.js";
import { UnsupportedTransformError } from "./transforms.js";
import {
  CCC_KEYS,
  CCC_VALUES,
  NFD_KEYS,
  NFD_STARTS,
  NFD_VALUES,
} from "./normalization_data.js";

export type NormalizationOp = "nfc" | "nfd" | "nfkc" | "nfkd";

/** A defensive depth bound: the sealed artifact is acyclic (the bake
 * verifies it), and the canonical table is fully expanded. */
const COMPAT_DEPTH_LIMIT = 32;

function memo<T>(key: string, loader: () => T): T {
  const cache = Context.transforms;
  if (!cache.has(key)) cache.set(key, loader());
  return cache.get(key) as T;
}

/** "U+XXXX" → number (the UCD code point spelling the artifacts use). */
function parseCodePoint(token: string): number {
  return parseInt(token.startsWith("U+") ? token.slice(2) : token, 16);
}

function hexCodePoint(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** The canonical decompositions (fully expanded, Hangul algorithmic and
 * not listed) from the generated UCD 18.0.0 table. */
export function canonicalDecompositions(): ReadonlyMap<number, readonly number[]> {
  return memo("normalization:nfd", () => {
    const m = new Map<number, readonly number[]>();
    for (let i = 0; i < NFD_KEYS.length; i += 1) {
      m.set(NFD_KEYS[i], NFD_VALUES.slice(NFD_STARTS[i], NFD_STARTS[i + 1]));
    }
    return m;
  });
}

/** The canonical combining classes (UAX #44 ccc) of every code point
 * that has one (ccc != 0). */
export function combiningClasses(): ReadonlyMap<number, number> {
  return memo("normalization:ccc", () => {
    const m = new Map<number, number>();
    for (let i = 0; i < CCC_KEYS.length; i += 1) {
      m.set(CCC_KEYS[i], CCC_VALUES[i]);
    }
    return m;
  });
}

/** The compatibility decompositions (raw one-step targets) from the
 * sealed normalization.json artifact. Requires the sealed package. */
function compatibilityDecompositions(): ReadonlyMap<number, readonly number[]> {
  return memo("normalization:compat", () => {
    const artifact = Cldr.normalization() as {
      compatibility_decompositions?: Record<string, string[]>;
    };
    const m = new Map<number, readonly number[]>();
    for (const [cp, targets] of Object.entries(artifact.compatibility_decompositions ?? {})) {
      m.set(parseCodePoint(cp), targets.map(parseCodePoint));
    }
    return m;
  });
}

/** The Full_Composition_Exclusion set from normalization.json: a
 * composition pass must never compose one of these back. */
function compositionExclusions(): ReadonlySet<number> {
  return memo("normalization:exclusions", () => {
    const artifact = Cldr.normalization() as { composition_exclusions?: string[] };
    const s = new Set<number>();
    for (const token of artifact.composition_exclusions ?? []) s.add(parseCodePoint(token));
    return s;
  });
}

/** The canonical composition table (primary composites): derived from
 * the canonical NFD table ([a, b] → composite), skipping the
 * Full_Composition_Exclusion composites and the non-starter heads; a
 * longer decomposition composes through the intermediate composite. */
function composeTable(): ReadonlyMap<string, number> {
  return memo("normalization:compose", () => {
    const dec = canonicalDecompositions();
    const ccc = combiningClasses();
    const excluded = compositionExclusions();
    const bySeq = new Map<string, number>();
    for (const [cp, d] of dec) {
      if (excluded.has(cp)) continue;
      if (d.length > 1) bySeq.set(d.join(","), cp);
    }
    const table = new Map<string, number>();
    for (const [cp, d] of dec) {
      if (excluded.has(cp)) continue;
      if (d.length < 2) continue;
      if ((ccc.get(d[0]) ?? 0) > 0) continue;
      if (d.length === 2) {
        table.set(`${d[0]}:${d[1]}`, cp);
      } else {
        const prefix = bySeq.get(d.slice(0, -1).join(","));
        if (prefix !== undefined) table.set(`${prefix}:${d[d.length - 1]}`, cp);
      }
    }
    return table;
  });
}

// ---- the four forms --------------------------------------------------------

/** UAX #15 canonical ordering: a stable bubble pass per run of
 * non-starters, ordered by combining class. */
function canonicalOrder(out: number[]): number[] {
  const ccc = combiningClasses();
  let i = 1;
  while (i < out.length) {
    const cls = ccc.get(out[i]) ?? 0;
    if (cls > 0) {
      let j = i - 1;
      while (j >= 0) {
        const prev = ccc.get(out[j]) ?? 0;
        if (prev === 0 || prev <= cls) break;
        const tmp = out[j];
        out[j] = out[j + 1];
        out[j + 1] = tmp;
        j -= 1;
      }
    }
    i += 1;
  }
  return out;
}

function decomposeCanonical(out: number[], cp: number): void {
  if (cp >= 0xac00 && cp <= 0xd7a3) {
    const index = cp - 0xac00;
    const t = index % 28;
    out.push(0x1100 + Math.floor(index / 588));
    out.push(0x1161 + Math.floor((index % 588) / 28));
    if (t > 0) out.push(0x11a7 + t);
    return;
  }
  const d = canonicalDecompositions().get(cp);
  if (d !== undefined) {
    for (const c of d) out.push(c);
  } else {
    out.push(cp);
  }
}

function decomposeCompat(
  out: number[],
  cp: number,
  compat: ReadonlyMap<number, readonly number[]>,
  depth: number,
): void {
  if (depth >= COMPAT_DEPTH_LIMIT) {
    throw new UnsupportedTransformError(
      `compatibility decomposition cycle at ${hexCodePoint(cp)}`,
    );
  }
  const d = compat.get(cp);
  if (d !== undefined) {
    // A compatibility entry: expand through the compatibility table
    // again (targets may re-enter compatibility or canonical entries).
    for (const c of d) decomposeCompat(out, c, compat, depth + 1);
    return;
  }
  if (cp >= 0xac00 && cp <= 0xd7a3) {
    decomposeCanonical(out, cp);
    return;
  }
  const canonical = canonicalDecompositions().get(cp);
  if (canonical !== undefined) {
    // A canonical decomposition: its targets expand through the
    // compatibility table too (U+0385 → U+00A8 U+0301 → SPACE U+0308
    // U+0301 under NFKD).
    for (const c of canonical) decomposeCompat(out, c, compat, depth + 1);
    return;
  }
  out.push(cp);
}

function nfdCps(slice: number[]): number[] {
  const out: number[] = [];
  for (const cp of slice) decomposeCanonical(out, cp);
  return canonicalOrder(out);
}

function nfkdCps(slice: number[]): number[] {
  const compat = compatibilityDecompositions();
  const out: number[] = [];
  for (const cp of slice) decomposeCompat(out, cp, compat, 0);
  return canonicalOrder(out);
}

/** UAX #15 canonical composition over a canonically ordered
 * decomposition: Hangul algorithmically, the rest from the derived
 * composition table, skipping the Full_Composition_Exclusion
 * composites. */
function composeCps(decomposed: number[]): number[] {
  const ccc = combiningClasses();
  const table = composeTable();
  const excluded = compositionExclusions();
  const out: number[] = [];
  let starter = -1;
  let lastCcc = 0;
  for (const cp of decomposed) {
    // Hangul composition (L + V → LV, LV + T → LVT)
    if (
      starter >= 0 &&
      lastCcc === 0 &&
      cp >= 0x1161 &&
      cp <= 0x1175 &&
      out[starter] >= 0x1100 &&
      out[starter] <= 0x1112
    ) {
      const l = out[starter] - 0x1100;
      out[starter] = 0xac00 + (l * 21 + (cp - 0x1161)) * 28;
      continue;
    }
    if (
      starter >= 0 &&
      lastCcc === 0 &&
      cp >= 0x11a8 &&
      cp <= 0x11c2 &&
      out[starter] >= 0xac00 &&
      out[starter] <= 0xd7a3 &&
      (out[starter] - 0xac00) % 28 === 0
    ) {
      out[starter] += cp - 0x11a7;
      continue;
    }
    const cls = ccc.get(cp) ?? 0;
    if (starter >= 0 && (lastCcc === 0 || lastCcc < cls)) {
      let comp = table.get(`${out[starter]}:${cp}`);
      if (comp !== undefined && excluded.has(comp)) comp = undefined;
      if (comp !== undefined) {
        out[starter] = comp;
        continue;
      }
    }
    out.push(cp);
    if (cls === 0) {
      starter = out.length - 1;
      lastCcc = 0;
    } else {
      lastCcc = cls;
    }
  }
  return out;
}

/** NFC/NFD/NFKC/NFKD over a code point slice, over the baked UCD
 * 18.0.0 tables. NFD needs no CLDR data; NFC, NFKC and NFKD read the
 * sealed normalization.json artifact (CldrError when it is absent). */
export function normalizeCodePoints(op: NormalizationOp, slice: number[]): number[] {
  switch (op) {
    case "nfd":
      return nfdCps(slice);
    case "nfc":
      return composeCps(nfdCps(slice));
    case "nfkd":
      return nfkdCps(slice);
    case "nfkc":
      return composeCps(nfkdCps(slice));
    default:
      throw new UnsupportedTransformError(`unknown normalization ${JSON.stringify(op)}`);
  }
}
