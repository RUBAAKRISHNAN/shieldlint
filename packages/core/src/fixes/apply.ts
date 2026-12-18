import type { Position, TextEdit } from "../types.js";

/** Convert a 0-based line/column to a character offset in `code`. */
export function offsetAt(code: string, pos: Position): number {
  let offset = 0;
  for (let line = 0; line < pos.line; line++) {
    const nl = code.indexOf("\n", offset);
    if (nl === -1) return code.length;
    offset = nl + 1;
  }
  return Math.min(offset + pos.column, code.length);
}

/**
 * Apply text edits to a string. Edits are applied from the end of the file backwards,
 * so earlier offsets stay valid. Overlapping edits are rejected (the later one is dropped),
 * which is what "Fix all" needs when two fixes touch the same code.
 */
export function applyEdits(code: string, edits: TextEdit[]): string {
  const resolved = edits
    .map((e, i) => ({
      start: offsetAt(code, e.range.start),
      end: offsetAt(code, e.range.end),
      text: e.newText,
      i,
    }))
    // Sort by start; for equal starts keep the original order (stable inserts).
    .sort((a, b) => a.start - b.start || a.i - b.i);

  const accepted: typeof resolved = [];
  let lastEnd = -1;
  for (const e of resolved) {
    if (e.start < lastEnd) continue; // overlaps the previous edit
    accepted.push(e);
    lastEnd = Math.max(lastEnd, e.end);
  }

  let out = code;
  for (let k = accepted.length - 1; k >= 0; k--) {
    const e = accepted[k]!;
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  }
  return out;
}
