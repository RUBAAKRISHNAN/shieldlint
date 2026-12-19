import { describe, expect, it } from "vitest";
import { applyEdits, diffEdits } from "../src/index.js";

describe("diffEdits", () => {
  it("turns one text into the other, whatever changed", () => {
    const texts = ["", "a", "a\n", "a\nb", "a\nb\nc\n", "b\nc", "x\na\ny\nb\nz", "\n\n", "c\nb\na"];
    for (const from of texts) {
      for (const to of texts) {
        expect(applyEdits(from, diffEdits(from, to)), JSON.stringify([from, to])).toBe(to);
      }
    }
  });

  it("works on random line changes", () => {
    // Small seeded generator, so a failure can be reproduced.
    let seed = 42;
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const text = (): string => Array.from({ length: rnd(9) }, () => "abc"[rnd(3)]).join("\n");
    for (let k = 0; k < 2000; k++) {
      const [from, to] = [text(), text()];
      expect(applyEdits(from, diffEdits(from, to)), JSON.stringify([from, to])).toBe(to);
    }
  });

  it("touches only the changed lines", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
    const after = [...lines];
    after[10] = "changed";
    after.splice(50, 0, "inserted");
    const edits = diffEdits(lines.join("\n"), after.join("\n"));
    expect(edits.map((e) => e.newText)).toEqual(["changed\n", "inserted\n"]);
    expect(edits.map((e) => e.range.start.line)).toEqual([10, 50]);
  });

  it("falls back to one replacement for huge differences", () => {
    const a = Array.from({ length: 2100 }, (_, i) => `a${i}`).join("\n");
    const b = Array.from({ length: 2100 }, (_, i) => `b${i}`).join("\n");
    const edits = diffEdits(a, b);
    expect(edits).toHaveLength(1);
    expect(applyEdits(a, edits)).toBe(b);
  });
});
