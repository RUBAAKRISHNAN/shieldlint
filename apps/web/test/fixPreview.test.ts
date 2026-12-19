import { applyEdits, scan } from "@shieldlint/core";
import { describe, expect, it } from "vitest";
import { EXAMPLE } from "../src/example.js";
import { applyFix, previewFix } from "../src/fixPreview.js";

const edit = (l1: number, c1: number, l2: number, c2: number, newText: string) => ({
  range: { start: { line: l1, column: c1 }, end: { line: l2, column: c2 } },
  newText,
});

describe("applyFix", () => {
  it("gives the same result as core, with both kinds of line endings", () => {
    for (const code of [EXAMPLE, EXAMPLE.replaceAll("\n", "\r\n")]) {
      const fixes = scan(code).flatMap((f) => (f.fix ? [f.fix] : []));
      expect(fixes.length).toBeGreaterThan(3);
      for (const { edits } of fixes) {
        const expected = applyEdits(code, edits).replace(
          /\r?\n/g,
          code.includes("\r") ? "\r\n" : "\n",
        );
        expect(applyFix(code, edits)).toBe(expected);
      }
    }
  });

  it("keeps the order of inserts at the same place", () => {
    const edits = [edit(0, 1, 0, 1, "1"), edit(0, 1, 0, 1, "2"), edit(1, 0, 1, 1, "X")];
    expect(applyFix("ab\ncd", edits)).toBe("a12b\nXd");
    expect(applyFix("ab\ncd", edits)).toBe(applyEdits("ab\ncd", edits));
  });
});

describe("previewFix", () => {
  it("shows a changed line as removed and added", () => {
    expect(previewFix("a\nb(1)\nc", [edit(1, 2, 1, 3, "2")])).toEqual([
      { line: 2, removed: ["b(1)"], added: ["b(2)"] },
    ]);
  });

  it("shows an inserted line without repeating its neighbour", () => {
    expect(previewFix("a\nb", [edit(1, 0, 1, 0, "new\n")])).toEqual([
      { line: 2, removed: [], added: ["new"] },
    ]);
  });

  it("joins edits on one line and separates distant ones", () => {
    const changes = previewFix("f(a, b)\r\nx\r\ny", [
      edit(0, 5, 0, 6, "B"),
      edit(0, 2, 0, 3, "A"),
      edit(2, 0, 2, 1, ""),
    ]);
    expect(changes).toEqual([
      { line: 1, removed: ["f(a, b)"], added: ["f(A, B)"] },
      { line: 3, removed: ["y"], added: [""] },
    ]);
  });

  it("agrees with the real fixes for the example", () => {
    const fixes = scan(EXAMPLE).flatMap((f) => (f.fix ? [f.fix] : []));
    expect(fixes.length).toBeGreaterThan(3);
    for (const { edits } of fixes) {
      // Replaying the preview on the code must give the same result as applying the edits.
      const lines = EXAMPLE.split("\n");
      for (const c of previewFix(EXAMPLE, edits).reverse())
        expect(lines.splice(c.line - 1, c.removed.length, ...c.added)).toEqual(c.removed);
      expect(lines.join("\n")).toBe(applyEdits(EXAMPLE, edits));
    }
  });
});
