import type { TextEdit } from "../types.js";

/** Above this many table cells (about 2,000 x 2,000 changed lines) one big replacement is used. */
const MAX_CELLS = 4_000_000;

/**
 * Line edits that turn `before` into `after`.
 *
 * "Fix all" works in several rounds, so its result is a whole new text. Replacing the whole
 * document with it would move the cursor and fold state and make a noisy undo step; these
 * edits touch only the lines that really changed.
 */
export function diffEdits(before: string, after: string): TextEdit[] {
  if (before === after) return [];
  const a = before.split("\n");
  const b = after.split("\n");

  // Most of the file is unchanged: skip the equal lines at both ends.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let aEnd = a.length;
  let bEnd = b.length;
  while (aEnd > head && bEnd > head && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd--;
    bEnd--;
  }

  const edits: TextEdit[] = [];
  const push = (a0: number, a1: number, b0: number, b1: number): void => {
    if (a0 === a1 && b0 === b1) return;
    edits.push(lineEdit(a, a0, a1, b.slice(b0, b1)));
  };

  const n = aEnd - head;
  const m = bEnd - head;
  if (n * m > MAX_CELLS) {
    push(head, aEnd, head, bEnd);
    return edits;
  }

  // Longest common subsequence: lcs[i][j] = equal lines still available from a[i], b[j] on.
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] =
        a[head + i] === b[head + j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  let startA = 0;
  let startB = 0;
  while (i < n && j < m) {
    if (a[head + i] === b[head + j]) {
      push(head + startA, head + i, head + startB, head + j);
      startA = ++i;
      startB = ++j;
    } else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) i++;
    else j++;
  }
  push(head + startA, aEnd, head + startB, bEnd);
  return edits;
}

/** Replace lines [from, to) of `lines` by `replacement`, taking care of the newline at the end. */
function lineEdit(lines: string[], from: number, to: number, replacement: string[]): TextEdit {
  const text = replacement.join("\n");
  if (to < lines.length) {
    return {
      range: { start: { line: from, column: 0 }, end: { line: to, column: 0 } },
      newText: replacement.length > 0 ? `${text}\n` : "",
    };
  }
  // The edit reaches the end of the file, where the last line has no newline of its own:
  // use the newline before the first replaced line instead.
  const last = lines.length - 1;
  const end = { line: last, column: lines[last]!.length };
  if (from === 0) return { range: { start: { line: 0, column: 0 }, end }, newText: text };
  return {
    range: { start: { line: from - 1, column: lines[from - 1]!.length }, end },
    newText: replacement.length > 0 ? `\n${text}` : "",
  };
}
