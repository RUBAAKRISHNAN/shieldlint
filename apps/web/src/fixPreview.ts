import type { TextEdit } from "@shieldlint/core";

/** A place in the file that a fix changes. */
export interface Change {
  /** 1-based line where the change starts. */
  line: number;
  removed: string[];
  added: string[];
}

/**
 * The code with a fix applied. Core has the same function, but importing it would put the whole
 * scanner in the website; a test checks that both give the same result.
 */
export function applyFix(code: string, edits: TextEdit[]): string {
  const starts = [0];
  for (let i = code.indexOf("\n"); i !== -1; i = code.indexOf("\n", i + 1)) starts.push(i + 1);
  const offset = (p: { line: number; column: number }): number =>
    (starts[p.line] ?? code.length) + p.column;

  // From the end backwards, so earlier offsets stay right. Reversing first keeps the order of
  // inserts at the same place.
  const backwards = [...edits]
    .reverse()
    .sort((a, b) => offset(b.range.start) - offset(a.range.start));
  let out = code;
  for (const { range, newText } of backwards)
    out = out.slice(0, offset(range.start)) + newText + out.slice(offset(range.end));
  // Keep one kind of line ending; fixes are written with \n.
  return code.includes("\r\n") ? out.replace(/\r?\n/g, "\r\n") : out;
}

/** Show a fix as removed and added lines, one entry per place it touches. */
export function previewFix(code: string, edits: TextEdit[]): Change[] {
  const lines = code.split(/\r?\n/);
  const sorted = [...edits].sort(
    (a, b) =>
      a.range.start.line - b.range.start.line || a.range.start.column - b.range.start.column,
  );

  // Edits that share a line are one change.
  const groups: { first: number; last: number; edits: TextEdit[] }[] = [];
  for (const e of sorted) {
    const group = groups.at(-1);
    if (group && e.range.start.line <= group.last) {
      group.edits.push(e);
      group.last = Math.max(group.last, e.range.end.line);
    } else groups.push({ first: e.range.start.line, last: e.range.end.line, edits: [e] });
  }

  return groups.map(({ first, last, edits: own }) => {
    const before = lines.slice(first, last + 1);
    let text = before.join("\n");
    const offset = (p: { line: number; column: number }): number =>
      before.slice(0, p.line - first).reduce((n, l) => n + l.length + 1, 0) + p.column;
    // From the end backwards, so earlier offsets stay right.
    for (const { range, newText } of [...own].reverse())
      text = text.slice(0, offset(range.start)) + newText + text.slice(offset(range.end));
    const after = text.split("\n");

    // Leave out equal lines at both ends: an inserted line doesn't "change" its neighbour.
    let head = 0;
    while (head < before.length && head < after.length && before[head] === after[head]) head++;
    let tail = 0;
    while (
      tail < before.length - head &&
      tail < after.length - head &&
      before.at(-1 - tail) === after.at(-1 - tail)
    )
      tail++;
    return {
      line: first + head + 1,
      removed: before.slice(head, before.length - tail),
      added: after.slice(head, after.length - tail),
    };
  });
}
