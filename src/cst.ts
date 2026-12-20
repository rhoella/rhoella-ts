/**
 * The concrete syntax tree (rhoella/rhoella#271): a lossless,
 * span-carrying view of an FTL resource. Every character of the source
 * belongs to exactly one node:
 *
 *   comment  — a `#` comment line (trivia)
 *   blank    — a whitespace-only line outside a message block (trivia)
 *   message  — a message (or term) block: its id line, continuation
 *              lines, attribute lines and interior blank lines
 *   junk     — any line the parser does not take
 *
 * Spans are [start, stop) code-point offsets into the source; line and
 * column are 1-based (columns in code points). `cstPrint` concatenates
 * the nodes' slices — the round-trip: parse -> print -> parse is
 * identical.
 *
 * `CstStream` is the incremental parser: `feed(chunk)` returns the
 * nodes that have become stable (a chunk boundary never splits a node),
 * and `finish` returns the rest. The entries of the concatenated feeds
 * equal `cstParse(source)`.
 *
 * `cstDiagnostics` is the first consumer of the spans: the parser's
 * error records with line/column and the node's span.
 */
import { parseWithJunk, type BundleError } from "./index.js";

export interface CstAttribute {
  name: string;
  name_span: [number, number];
  span: [number, number];
}

export interface CstEntry {
  kind: string;
  span: [number, number];
  line: number;
  text: string;
  id?: string;
  id_span?: [number, number];
  attributes?: CstAttribute[];
}

export interface CstDiagnostic {
  type: string;
  message: string;
  line: number;
  column: number;
  span: [number, number];
}

const ID_LINE = /^(-?[A-Za-z][A-Za-z0-9_-]*)[ \t]*=[ \t]?(.*)$/;
const ATTR_LINE = /^\.([A-Za-z][A-Za-z0-9_-]*)[ \t]*=[ \t]?(.*)$/;

function isWs(c: string): boolean {
  return (
    c === " " || c === "\t" || c === "\n" || c === "\x0b" || c === "\x0c" ||
    c === "\r" || c === "\0"
  );
}

function isBlankRange(chars: string[], a: number, b: number): boolean {
  for (let i = a; i < b; i++) {
    if (!isWs(chars[i])) return false;
  }
  return true;
}

function stripBounds(chars: string[], a: number, b: number): [number, number] {
  let start = a;
  let stop = b;
  while (start < stop && isWs(chars[start])) start += 1;
  while (stop > start && isWs(chars[stop - 1])) stop -= 1;
  return [start, stop];
}

function scanLines(chars: string[]): Array<[number, number]> {
  const lines: Array<[number, number]> = [];
  const len = chars.length;
  let pos = 0;
  while (pos < len) {
    let nl = -1;
    let cr = -1;
    for (let i = pos; i < len; i++) {
      if (chars[i] === "\n") {
        nl = i;
        break;
      }
      if (chars[i] === "\r" && cr === -1) cr = i;
    }
    if (nl === -1 && cr === -1) {
      lines.push([pos, len]);
      break;
    }
    if (cr !== -1 && (nl === -1 || cr < nl)) {
      const stop = cr + 1 < len && chars[cr + 1] === "\n" ? cr + 2 : cr + 1;
      lines.push([pos, stop]);
      pos = stop;
    } else {
      lines.push([pos, nl + 1]);
      pos = nl + 1;
    }
  }
  return lines;
}

function lineText(chars: string[], span: [number, number]): string {
  let [start, stop] = span;
  if (stop > start && chars[stop - 1] === "\n") stop -= 1;
  if (stop > start && chars[stop - 1] === "\r") stop -= 1;
  return chars.slice(start, stop).join("");
}

interface AttrRecord {
  name: string;
  name_span: [number, number];
  start: number;
  last_stop: number;
  lines: string[];
}

class Block {
  value: string[];
  attrs: AttrRecord[] = [];
  current: number | null = null;

  constructor(rest: string) {
    this.value = [rest];
  }

  unbalanced(): boolean {
    const raw: string[] = [...this.value];
    for (const attr of this.attrs) raw.push(...attr.lines);
    const joined = raw.join("\n");
    let open = 0;
    let inString = false;
    for (const ch of joined) {
      if (inString) {
        if (ch === '"') inString = false;
      } else if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        open += 1;
      } else if (ch === "}") {
        open -= 1;
      }
    }
    return open > 0;
  }
}

function leaf(kind: string, chars: string[], span: [number, number], lineNo: number): CstEntry {
  return {
    kind,
    span: [span[0], span[1]],
    line: lineNo,
    text: chars.slice(span[0], span[1]).join(""),
  };
}

function parseBlock(
  chars: string[],
  lines: Array<[number, number]>,
  index: number,
  id: string,
  rest: string,
  entries: CstEntry[],
): number {
  const first = lines[index];
  const block = new Block(rest);
  let i = index + 1;
  const n = lines.length;
  while (i < n) {
    const span = lines[i];
    const text = lineText(chars, span);
    if (ID_LINE.test(text) || text.startsWith("#")) break;
    if (isBlankRange(chars, span[0], span[1])) {
      // note: the range includes the terminator; the blank test is over
      // the line content — the terminator is whitespace anyway.
      let j = i + 1;
      while (j < n && isBlankRange(chars, lines[j][0], lines[j][1])) j += 1;
      const next = j < n ? lineText(chars, lines[j]) : null;
      if (next !== null && (next.startsWith(" ") || next.startsWith("\t") || block.unbalanced())) {
        const lastStop = lines[j - 1][1];
        for (let k = i; k < j; k++) {
          if (block.current === null) {
            block.value.push("");
          } else {
            block.attrs[block.current].lines.push("");
            if (lastStop > block.attrs[block.current].last_stop) {
              block.attrs[block.current].last_stop = lastStop;
            }
          }
        }
        i = j;
        continue;
      }
      break;
    }
    const [sa, sb] = stripBounds(chars, span[0], span[1]);
    const stripped = chars.slice(sa, sb).join("");
    const indented = text.startsWith(" ") || text.startsWith("\t");
    const attr = indented ? ATTR_LINE.exec(stripped) : null;
    if (attr) {
      const name = attr[1];
      const nameStart = sa + 1;
      const nameSpan: [number, number] = [nameStart, nameStart + name.length];
      let idx = block.attrs.findIndex((a) => a.name === name);
      if (idx === -1) {
        block.attrs.push({
          name,
          name_span: nameSpan,
          start: span[0],
          last_stop: span[1],
          lines: [attr[2]],
        });
        idx = block.attrs.length - 1;
      } else {
        block.attrs[idx].name_span = nameSpan;
        block.attrs[idx].start = span[0];
        block.attrs[idx].last_stop = span[1];
        block.attrs[idx].lines = [attr[2]];
      }
      block.current = idx;
      i += 1;
    } else if (indented || block.unbalanced()) {
      const content = lineText(chars, span);
      if (block.current === null) {
        block.value.push(content);
      } else {
        block.attrs[block.current].lines.push(content);
        if (span[1] > block.attrs[block.current].last_stop) {
          block.attrs[block.current].last_stop = span[1];
        }
      }
      i += 1;
    } else {
      break;
    }
  }
  const stop = lines[i - 1][1];
  entries.push({
    kind: "message",
    span: [first[0], stop],
    line: index + 1,
    text: chars.slice(first[0], stop).join(""),
    id,
    id_span: [first[0], first[0] + id.length],
    attributes: block.attrs.map((a) => ({
      name: a.name,
      name_span: a.name_span,
      span: [a.start, a.last_stop] as [number, number],
    })),
  });
  return i;
}

/** Parse a source into its CST entries (contiguous, covering the source). */
export function cstParse(source: string): CstEntry[] {
  const chars = Array.from(source);
  const lines = scanLines(chars);
  const entries: CstEntry[] = [];
  let i = 0;
  const n = lines.length;
  while (i < n) {
    const span = lines[i];
    const text = lineText(chars, span);
    const match = ID_LINE.exec(text);
    if (match) {
      i = parseBlock(chars, lines, i, match[1], match[2], entries);
    } else if (text.startsWith("#")) {
      entries.push(leaf("comment", chars, span, i + 1));
      i += 1;
    } else if (isBlankRange(chars, span[0], span[1])) {
      entries.push(leaf("blank", chars, span, i + 1));
      i += 1;
    } else {
      entries.push(leaf("junk", chars, span, i + 1));
      i += 1;
    }
  }
  return entries;
}

/** The round-trip printer: the nodes' source slices, concatenated. */
export function cstPrint(entries: CstEntry[]): string {
  return entries.map((e) => e.text).join("");
}

/** The parser's error records with positions — the first consumer of
 * the spans. */
export function cstDiagnostics(source: string): CstDiagnostic[] {
  const out: CstDiagnostic[] = [];
  for (const entry of cstParse(source)) {
    if (entry.kind === "junk") {
      const content = entry.text.replace(/\r?\n$/, "").replace(/\r$/, "");
      out.push({
        type: "Parser",
        message: `junk line ${JSON.stringify(content)}`,
        line: entry.line,
        column: 1,
        span: entry.span,
      });
    } else if (entry.kind === "message") {
      const errors: BundleError[] = parseWithJunk(entry.text).errors;
      for (const err of errors) {
        out.push({
          type: err.type,
          message: err.desc,
          line: entry.line,
          column: 1,
          span: entry.span,
        });
      }
    }
  }
  return out;
}

/** The incremental parser: `feed(chunk)` returns the entries that have
 * become stable; `finish` returns the rest. The emitted entries equal
 * `cstParse` of the whole input. */
export class CstStream {
  private buffer = "";
  private emitted = 0;

  feed(chunk: string): CstEntry[] {
    this.buffer += chunk;
    return this.emit(false);
  }

  finish(): CstEntry[] {
    return this.emit(true);
  }

  private emit(final: boolean): CstEntry[] {
    const entries = cstParse(this.buffer);
    let holdFrom = entries.length;
    if (!final) {
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].kind === "message") {
          holdFrom = Math.min(holdFrom, i);
          break;
        }
      }
      if (this.buffer.length > 0 && !this.buffer.endsWith("\n") && entries.length > 0) {
        holdFrom = Math.min(holdFrom, entries.length - 1);
      }
    }
    const newly = entries.slice(this.emitted, holdFrom);
    if (holdFrom > this.emitted) this.emitted = holdFrom;
    return newly;
  }
}
