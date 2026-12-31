/**
 * The shared Unicode set and property machinery of the CLDR-driven
 * engines (rhoella/rhoella#442 segmentation, #445 transforms): a set of
 * Unicode scalar values as sorted, disjoint, inclusive [lo, hi] ranges
 * with the UnicodeSet algebra, and the \p{...} / \P{...} property
 * resolver over the sealed unicode-properties.json artifact (UCD
 * 18.0.0).
 *
 * Port of the Ruby reference reference/ruby/rhoella/unicode_set.rb: the
 * segmentation rule parser and the transform rule compiler both parse
 * `[ ... ]` sets against this module.
 */
import { CldrError } from "./cldr.js";

/** The last Unicode scalar value. */
const MAX_CP = 0x10ffff;

export type Range = readonly [number, number];

/** The sealed `unicode-properties.json` artifact (UCD 18.0.0): the
 * property tables as sorted, disjoint, inclusive [lo, hi] ranges, with
 * the UCD alias tables. */
export interface UnicodePropertiesArtifact {
  cldr_release?: string;
  unicode_version: string;
  properties: Record<string, Record<string, Range[]>>;
  property_aliases?: Record<string, string>;
  value_aliases?: Record<string, Record<string, string>>;
}

/** A set of Unicode scalar values as sorted, disjoint, inclusive
 * [lo, hi] ranges — the UnicodeSet subset the baked rules use. */
export class ClassSet {
  readonly ranges: ReadonlyArray<Range>;

  constructor(ranges: ReadonlyArray<Range>) {
    this.ranges = normalizeRanges(ranges);
  }

  static universe(): ClassSet {
    return new ClassSet([[0, MAX_CP]]);
  }

  static empty(): ClassSet {
    return new ClassSet([]);
  }

  get isEmpty(): boolean {
    return this.ranges.length === 0;
  }

  union(other: ClassSet): ClassSet {
    return new ClassSet([...this.ranges, ...other.ranges]);
  }

  intersect(other: ClassSet): ClassSet {
    const out: Range[] = [];
    const a = this.ranges;
    const b = other.ranges;
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      const lo = a[i][0] > b[j][0] ? a[i][0] : b[j][0];
      const hi = a[i][1] < b[j][1] ? a[i][1] : b[j][1];
      if (lo <= hi) out.push([lo, hi]);
      if (a[i][1] < b[j][1]) i += 1;
      else j += 1;
    }
    return new ClassSet(out);
  }

  difference(other: ClassSet): ClassSet {
    const out: Range[] = [];
    const b = other.ranges;
    for (const [lo, hi] of this.ranges) {
      let cur = lo;
      for (const [blo, bhi] of b) {
        if (blo > hi) break;
        if (bhi < cur) continue;
        if (cur < blo) out.push([cur, blo - 1]);
        cur = bhi + 1;
        if (cur > hi) break;
      }
      if (cur <= hi) out.push([cur, hi]);
    }
    return new ClassSet(out);
  }

  complement(): ClassSet {
    const out: Range[] = [];
    let cur = 0;
    for (const [lo, hi] of this.ranges) {
      if (cur < lo) out.push([cur, lo - 1]);
      cur = hi + 1;
    }
    if (cur <= MAX_CP) out.push([cur, MAX_CP]);
    return new ClassSet(out);
  }

  member(cp: number): boolean {
    const r = this.ranges;
    let lo = 0;
    let hi = r.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [a, b] = r[mid];
      if (cp < a) hi = mid - 1;
      else if (cp > b) lo = mid + 1;
      else return true;
    }
    return false;
  }
}

function normalizeRanges(ranges: ReadonlyArray<Range>): ReadonlyArray<Range> {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const [lo, hi] = sorted[i];
    const last = out[out.length - 1];
    if (lo <= last[1] + 1) {
      if (hi > last[1]) last[1] = hi;
    } else {
      out.push([lo, hi]);
    }
  }
  return out;
}

const hasOwn = (obj: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

/** Resolves \p{...} / \P{...} property escapes against the sealed
 * unicode-properties.json artifact (UCD 18.0.0): properties keyed by
 * canonical name, values by canonical value name, with the UCD alias
 * tables; a lone name is a binary property (\p{Extended_Pictographic} →
 * True) or a General_Category / Script value (\p{Hiragana} →
 * Script=Hiragana, \p{L} → General_Category=L). `label` prefixes the
 * CldrError messages ("segmentation", "transforms"). */
export class Properties {
  private props: Record<string, Record<string, Range[]>>;
  private propAliases: Record<string, string>;
  private valueAliases: Record<string, Record<string, string>>;
  private cache = new Map<string, ClassSet>();
  private label: string;

  constructor(artifact: UnicodePropertiesArtifact, label = "cldr") {
    this.props = artifact.properties;
    this.propAliases = artifact.property_aliases ?? {};
    this.valueAliases = artifact.value_aliases ?? {};
    this.label = label;
  }

  property(text: string, negated: boolean): ClassSet {
    const set = this.lookup(text);
    return negated ? set.complement() : set;
  }

  private lookup(text: string): ClassSet {
    const cached = this.cache.get(text);
    if (cached !== undefined) return cached;
    const built = this.build(text);
    this.cache.set(text, built);
    return built;
  }

  private build(text: string): ClassSet {
    const eq = text.indexOf("=");
    const name = (eq >= 0 ? text.slice(0, eq) : text).trim();
    const value = eq >= 0 ? text.slice(eq + 1).trim() : undefined;
    const prop = hasOwn(this.propAliases, name) ? this.propAliases[name] : name;
    if (hasOwn(this.props, prop)) {
      if (value === undefined) {
        if (hasOwn(this.props[prop], "True")) {
          return this.fromTable(prop, "True");
        }
        throw new CldrError(`${this.label}: property ${JSON.stringify(name)} needs a value`);
      }
      const aliases = this.valueAliases[prop];
      const canon = aliases && hasOwn(aliases, value) ? aliases[value] : value;
      if (!hasOwn(this.props[prop], canon)) {
        throw new CldrError(
          `${this.label}: unknown value ${JSON.stringify(value)} for property ${prop}`,
        );
      }
      return this.fromTable(prop, canon);
    }
    // A bare name that is not a property: a General_Category value
    // ([:L:], [:Nd:], [:Uppercase_Letter:]) or a Script value
    // ([:Latin:], [:Hiragana:]) — the UnicodeSet shorthand.
    if (value === undefined) {
      for (const table of ["General_Category", "Script"]) {
        if (!hasOwn(this.props, table)) continue;
        const aliases = this.valueAliases[table] ?? {};
        const canon = hasOwn(aliases, name) ? aliases[name] : name;
        if (hasOwn(this.props[table], canon)) return this.fromTable(table, canon);
      }
    }
    throw new CldrError(`${this.label}: unknown Unicode property ${JSON.stringify(name)}`);
  }

  private fromTable(prop: string, value: string): ClassSet {
    return new ClassSet(this.props[prop][value]);
  }
}
