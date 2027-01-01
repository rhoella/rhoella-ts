/**
 * The localization workflow toolkit (rhoella/rhoella#495, #497): catalog
 * QA (comparing a translation catalog with its source), catalog diffing
 * (between two versions) and pseudo-localization. The analysis runs over
 * the engine's own Fluent parser (parse + cstDiagnostics) and the plural
 * rules of the target locale (Cldr.pluralRules); nothing renders.
 *
 * Port of the Ruby reference reference/ruby/rhoella/catalog.rb. Public
 * surfaces (index.ts):
 *   qaCatalog(sourceText, targetText, sourceLocale, targetLocale)
 *   diffCatalog(oldText, newText)
 *   pseudoLocalize(text)
 *
 * Finding and change records are plain objects with the keys code,
 * entry, attribute, detail (plus side on parse-error findings, "source"
 * or "target"), in a deterministic order — documented in the reference
 * docs/catalog-qa.md and pinned by tools/workflow_oracle.rb.
 */
import { Cldr } from "./cldr.js";
import { cstDiagnostics } from "./cst.js";
import type { CstDiagnostic } from "./cst.js";
import { parse } from "./index.js";
import type { CallArguments, Element, Message, RawElement } from "./index.js";

export interface QaFinding {
  code: string;
  entry: string | null;
  attribute: string | null;
  detail: string;
  side: string | null;
}

export interface CatalogChange {
  code: string;
  entry: string | null;
  attribute: string | null;
  detail: string;
}

/** The pseudo-localization accent map (rhoella/rhoella#497): ASCII
 * letters → their accented Latin counterpart, one code point for one;
 * every other code point is left unchanged. */
const PSEUDO_MAP: ReadonlyMap<number, number> = new Map<number, number>([
  [0x61, 0x00e1], [0x62, 0x0180], [0x63, 0x00e7], [0x64, 0x010f],
  [0x65, 0x00e9], [0x66, 0x0192], [0x67, 0x011d], [0x68, 0x0125],
  [0x69, 0x00ed], [0x6a, 0x0135], [0x6b, 0x0137], [0x6c, 0x013c],
  [0x6d, 0x1e3f], [0x6e, 0x00f1], [0x6f, 0x00f3], [0x70, 0x1e55],
  [0x71, 0x024b], [0x72, 0x0155], [0x73, 0x015b], [0x74, 0x0165],
  [0x75, 0x00fa], [0x76, 0x1e7d], [0x77, 0x0175], [0x78, 0x1e8b],
  [0x79, 0x00fd], [0x7a, 0x017a],
  [0x41, 0x00c1], [0x42, 0x0243], [0x43, 0x00c7], [0x44, 0x010e],
  [0x45, 0x00c9], [0x46, 0x0191], [0x47, 0x011c], [0x48, 0x0124],
  [0x49, 0x00cd], [0x4a, 0x0134], [0x4b, 0x0136], [0x4c, 0x013b],
  [0x4d, 0x1e3e], [0x4e, 0x00d1], [0x4f, 0x00d3], [0x50, 0x1e54],
  [0x51, 0x024a], [0x52, 0x0154], [0x53, 0x015a], [0x54, 0x0164],
  [0x55, 0x00da], [0x56, 0x1e7c], [0x57, 0x0174], [0x58, 0x1e8a],
  [0x59, 0x00dd], [0x5a, 0x0179],
]);

/** `pseudoLocalize(text)` — map the ASCII letters of text to their
 * accented pseudo-localization counterparts; everything else (digits,
 * punctuation, placeables, non-ASCII text) is unchanged. */
export function pseudoLocalize(text: string): string {
  const source = text == null ? "" : String(text);
  let out = "";
  for (const ch of source) {
    const cp = ch.codePointAt(0) as number;
    const mapped = PSEUDO_MAP.get(cp);
    out += mapped === undefined ? ch : String.fromCodePoint(mapped);
  }
  return out;
}

// --- parsing helpers ---------------------------------------------------

interface ParsedCatalog {
  byId: Map<string, Message>;
  order: string[];
  diagnostics: CstDiagnostic[];
}

/** Parse one FTL catalog: the entries in source order (first definition
 * of an id wins), and the parser diagnostics. */
function parseCatalog(text: string): ParsedCatalog {
  const source = text == null ? "" : String(text);
  const messages = parse(source);
  const byId = new Map<string, Message>();
  const order: string[] = [];
  for (const message of messages) {
    if (byId.has(message.id)) continue;
    byId.set(message.id, message);
    order.push(message.id);
  }
  const diagnostics = cstDiagnostics(source);
  return { byId, order, diagnostics };
}

/** The required plural categories of a locale: the CLDR cardinal
 * categories of the sealed plural rules plus "other"; null when the
 * package carries no rules for the locale (the check is skipped). */
function requiredPluralCategories(locale: string | null | undefined): string[] | null {
  if (locale == null) return null;
  const rules = Cldr.pluralRules(String(locale));
  if (!rules) return null;
  const required = new Set<string>(Object.keys(rules));
  required.add("other");
  return Array.from(required);
}

type AddFinding = (
  code: string,
  entry?: string | null,
  attribute?: string | null,
  detail?: string,
  side?: string | null,
) => void;

/** `qaCatalog(sourceText, targetText, sourceLocale, targetLocale)` —
 * compare an FTL translation catalog with its source. Returns the
 * deterministic finding list (docs/catalog-qa.md has the codes and the
 * order). */
export function qaCatalog(
  sourceText: string,
  targetText: string,
  sourceLocale: string | null = null,
  targetLocale: string | null = null,
): QaFinding[] {
  void sourceLocale;
  const source = parseCatalog(sourceText);
  const target = parseCatalog(targetText);
  const required = requiredPluralCategories(targetLocale);
  const findings: QaFinding[] = [];

  const add: AddFinding = (code, entry = null, attribute = null, detail = "", side = null) => {
    findings.push({
      code,
      entry: entry ?? null,
      attribute: attribute ?? null,
      detail: detail == null ? "" : String(detail),
      side: side ?? null,
    });
  };

  // Phase 1 — the parser diagnostics of both sides, source then target.
  const sides: Array<[string, ParsedCatalog]> = [["source", source], ["target", target]];
  for (const [side, catalog] of sides) {
    for (const diagnostic of catalog.diagnostics) {
      add("parse-error", null, null, diagnostic.message, side);
    }
  }

  // Phase 2 — every source entry, in source order.
  for (const id of source.order) {
    const src = source.byId.get(id) as Message;
    const tgt = target.byId.get(id);
    if (!tgt) {
      add("missing-message", id);
      continue;
    }
    const srcAttrs = Object.keys(src.attributes);
    const tgtAttrs = Object.keys(tgt.attributes);
    for (const name of srcAttrs) {
      if (!tgtAttrs.includes(name)) add("missing-attribute", id, name);
    }
    for (const name of tgtAttrs) {
      if (!srcAttrs.includes(name)) add("extra-attribute", id, name);
    }
    const term = id.startsWith("-");
    if (src.pattern && tgt.pattern) {
      qaPart(add, id, null, src.pattern, tgt.pattern, term);
    }
    for (const name of srcAttrs) {
      if (!tgtAttrs.includes(name)) continue;
      qaPart(add, id, name, src.attributes[name], tgt.attributes[name], term);
    }
  }

  // Phase 3 — every target entry, in target order: entries the source
  // lacks, then the plural-arm coverage of its NUMBER selects.
  for (const id of target.order) {
    const tgt = target.byId.get(id) as Message;
    if (!source.byId.has(id)) add("extra-message", id);
    if (!required) continue;
    for (const [attribute, elements] of targetParts(tgt)) {
      for (const arms of pluralSelects(elements)) {
        for (const category of required.filter((c) => !arms.includes(c)).sort()) {
          add("missing-plural-arm", id, attribute, category);
        }
      }
    }
  }
  return findings;
}

/** `diffCatalog(oldText, newText)` — the deterministic change list
 * between two FTL catalog versions (docs/catalog-qa.md). */
export function diffCatalog(oldText: string, newText: string): CatalogChange[] {
  const oldCatalog = parseCatalog(oldText);
  const newCatalog = parseCatalog(newText);
  const changes: CatalogChange[] = [];

  const add = (
    code: string,
    entry: string | null,
    attribute: string | null = null,
    detail = "",
  ): void => {
    changes.push({ code, entry, attribute, detail: detail == null ? "" : String(detail) });
  };

  for (const id of oldCatalog.order) {
    const o = oldCatalog.byId.get(id) as Message;
    const n = newCatalog.byId.get(id);
    if (!n) add("removed", id);
    else diffEntry(add, o, n, id);
  }
  for (const id of newCatalog.order) {
    if (!oldCatalog.byId.has(id)) add("added", id);
  }
  return changes;
}

// --- part comparison ---------------------------------------------------

function qaPart(
  add: AddFinding,
  entry: string | null,
  attribute: string | null,
  sourceElements: readonly RawElement[],
  targetElements: readonly RawElement[],
  term: boolean,
): void {
  if (!term) {
    if (deepEqual(normalized(sourceElements), normalized(targetElements))) {
      add("identical-to-source", entry, attribute);
    }
  }
  const sourceVars = variables(sourceElements);
  const targetVars = variables(targetElements);
  for (const name of sourceVars) {
    if (!targetVars.includes(name)) add("missing-variable", entry, attribute, name);
  }
  for (const name of targetVars) {
    if (!sourceVars.includes(name)) add("extra-variable", entry, attribute, name);
  }
  const sourceTerms = terms(sourceElements);
  const targetTerms = terms(targetElements);
  for (const name of sourceTerms) {
    if (!targetTerms.includes(name)) add("missing-term", entry, attribute, name);
  }
  for (const name of targetTerms) {
    if (!sourceTerms.includes(name)) add("extra-term", entry, attribute, name);
  }
}

function diffEntry(
  add: (code: string, entry: string | null, attribute?: string | null, detail?: string) => void,
  old: Message,
  next: Message,
  id: string,
): void {
  // The value part (attribute null): present↔absent or content differs.
  const oldValue = old.pattern;
  const newValue = next.pattern;
  if (oldValue || newValue) {
    const changed =
      !oldValue || !newValue || !deepEqual(normalized(oldValue), normalized(newValue));
    if (changed) add("changed-value", id);
    if (oldValue && newValue) diffPart(add, id, null, oldValue, newValue);
  }
  const oldAttrs = old.attributes;
  const newAttrs = next.attributes;
  const names = Array.from(new Set([...Object.keys(oldAttrs), ...Object.keys(newAttrs)])).sort();
  for (const name of names) {
    const inOld = Object.prototype.hasOwnProperty.call(oldAttrs, name);
    const inNew = Object.prototype.hasOwnProperty.call(newAttrs, name);
    if (!inNew) {
      add("removed-attribute", id, name);
    } else if (!inOld) {
      add("added-attribute", id, name);
    } else {
      if (!deepEqual(normalized(oldAttrs[name]), normalized(newAttrs[name]))) {
        add("changed-attribute", id, name);
      }
      diffPart(add, id, name, oldAttrs[name], newAttrs[name]);
    }
  }
}

function diffPart(
  add: (code: string, entry: string | null, attribute?: string | null, detail?: string) => void,
  entry: string | null,
  attribute: string | null,
  oldElements: readonly RawElement[],
  newElements: readonly RawElement[],
): void {
  const oldVars = variables(oldElements);
  const newVars = variables(newElements);
  for (const name of oldVars) {
    if (!newVars.includes(name)) add("variable-removed", entry, attribute, name);
  }
  for (const name of newVars) {
    if (!oldVars.includes(name)) add("variable-added", entry, attribute, name);
  }
  const oldTerms = terms(oldElements);
  const newTerms = terms(newElements);
  for (const name of oldTerms) {
    if (!newTerms.includes(name)) add("term-removed", entry, attribute, name);
  }
  for (const name of newTerms) {
    if (!oldTerms.includes(name)) add("term-added", entry, attribute, name);
  }
  const oldArms = pluralArmKeys(oldElements);
  const newArms = pluralArmKeys(newElements);
  for (const key of oldArms) {
    if (!newArms.includes(key)) add("arm-removed", entry, attribute, key);
  }
  for (const key of newArms) {
    if (!oldArms.includes(key)) add("arm-added", entry, attribute, key);
  }
}

// --- element walks -----------------------------------------------------

/** The (attribute, elements) parts of a message: the value (null
 * attribute) when present, then each attribute. */
function targetParts(message: Message): Array<[string | null, Element[]]> {
  const parts: Array<[string | null, Element[]]> = [];
  if (message.pattern) parts.push([null, message.pattern]);
  for (const name of Object.keys(message.attributes)) {
    parts.push([name, message.attributes[name]]);
  }
  return parts;
}

/** The arm-key lists of the NUMBER selects inside elements, in
 * element-walk order. */
function pluralSelects(elements: readonly RawElement[]): string[][] {
  const out: string[][] = [];
  eachElement(elements, (element) => {
    if (element.tag === "select" && isNumberSelector(element.selector)) {
      out.push(element.variants.map(([key]) => key));
    }
  });
  return out;
}

function isNumberSelector(selector: RawElement): boolean {
  return selector.tag === "func-ref" && selector.name === "NUMBER";
}

/** Yields every element of the tree (selectors, arms, call arguments) in
 * depth-first order. */
function eachElement(elements: readonly RawElement[], visit: (element: RawElement) => void): void {
  for (const element of elements) {
    visit(element);
    switch (element.tag) {
      case "select":
        eachElement([element.selector], visit);
        for (const [, arm] of element.variants) eachElement(arm, visit);
        eachElement(element.fallback, visit);
        break;
      case "term-ref":
        eachArgs(element.args, visit);
        break;
      case "term-attr":
        eachArgs(element.args, visit);
        break;
      case "func-ref":
        eachArgs(element.args, visit);
        break;
      default:
        break;
    }
  }
}

function eachArgs(args: CallArguments | null, visit: (element: RawElement) => void): void {
  if (!args) return;
  for (const value of args.positional ?? []) eachElement([value], visit);
  for (const value of Object.values(args.named ?? {})) eachElement([value], visit);
}

function uniqSorted(values: readonly string[]): string[] {
  return Array.from(new Set(values)).sort();
}

// --- normalized structural form ----------------------------------------

/** The normalized structural form of an element list — adjacency and
 * literal spans folded away — for equality comparisons. */
function normalized(elements: readonly RawElement[]): unknown[] {
  const out: unknown[] = [];
  for (const element of elements) out.push(normalizeElement(element));
  return out;
}

function normalizeElement(element: RawElement): unknown {
  switch (element.tag) {
    case "text":
      return ["text", element.value];
    case "units":
      return ["units", element.units];
    case "var":
      return ["var", element.value];
    case "message-ref":
      return ["message_ref", element.id];
    case "message-attr":
      return ["message_attr", element.id, element.attr];
    case "term-ref":
      return ["term_ref", element.id, normalizeArgs(element.args)];
    case "term-attr":
      return ["term_attr", element.id, element.attr, normalizeArgs(element.args)];
    case "func-ref":
      return ["func_ref", element.name, normalizeArgs(element.args)];
    case "select":
      return [
        "select",
        normalizeElement(element.selector),
        element.variants.map(([key, arm]) => [key, normalized(arm)]),
        normalized(element.fallback),
      ];
    default:
      return [
        String((element as { tag?: unknown }).tag ?? ""),
        String((element as unknown as Record<string, unknown>).value ?? ""),
      ];
  }
}

function normalizeArgs(args: CallArguments | null): unknown {
  if (!args) return null;
  return [
    normalized(args.positional ?? []),
    Object.keys(args.named ?? {})
      .sort()
      .map((name) => [name, normalized([args.named[name]])]),
  ];
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  return false;
}

/** The sorted distinct variable names in elements. */
function variables(elements: readonly RawElement[]): string[] {
  const out: string[] = [];
  eachElement(elements, (element) => {
    if (element.tag === "var") out.push(element.value);
  });
  return uniqSorted(out);
}

/** The sorted distinct term references in elements. */
function terms(elements: readonly RawElement[]): string[] {
  const out: string[] = [];
  eachElement(elements, (element) => {
    if (element.tag === "term-ref" || element.tag === "term-attr") out.push(element.id);
  });
  return uniqSorted(out);
}

/** The sorted distinct arm keys of the NUMBER selects in elements. */
function pluralArmKeys(elements: readonly RawElement[]): string[] {
  return uniqSorted(pluralSelects(elements).flat());
}
