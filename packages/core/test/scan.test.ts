import { describe, expect, it } from "vitest";
import * as t from "@babel/types";
import { applyEdits, offsetAt, scan, type Rule } from "../src/index.js";

/** A throwaway rule that flags every route, to test the scan() pipeline. */
const everyRoute: Rule = {
  id: "TEST1",
  name: "every-route",
  severity: "warning",
  description: "test",
  explanation: "**test**",
  check: (ctx) =>
    ctx.routes.map((r) => ({
      node: r.call.node,
      message: `route ${r.path}`,
      ...(r.path === "/b" ? { severity: "info" as const, suggestion: "x" } : {}),
    })),
};
const crashing: Rule = {
  ...everyRoute,
  id: "TEST2",
  check: () => {
    throw new Error("boom");
  },
};

const code = `const app = express();\napp.get("/b", h);\napp.get("/a", h);`;

describe("scan()", () => {
  it("builds findings with docs links and 0-based ranges, sorted by position", () => {
    const findings = scan(code, {}, [everyRoute]);
    expect(findings.map((f) => [f.message, f.severity, f.range.start.line])).toEqual([
      ["route /b", "info", 1],
      ["route /a", "warning", 2],
    ]);
    expect(findings[0]).toMatchObject({
      ruleId: "TEST1",
      explanation: "**test**",
      docsUrl: expect.stringMatching(/\/rules\/TEST1$/),
      suggestion: "x",
    });
  });

  it("applies rule config: disable and severity override", () => {
    expect(scan(code, { rules: { TEST1: false } }, [everyRoute])).toEqual([]);
    expect(scan(code, { rules: { TEST1: { enabled: false } } }, [everyRoute])).toEqual([]);
    expect(scan(code, { rules: { TEST1: "error" } }, [everyRoute]).map((f) => f.severity)).toEqual([
      "error",
      "error",
    ]);
    expect(scan(code, { rules: { TEST1: { severity: "info" } } }, [everyRoute])).toHaveLength(2);
  });

  it("still reports findings when a name is declared twice (half-edited file)", () => {
    const twice = `const a = 1;\nconst a = 2;\nconst apiKey = "abcd1234efgh";`;
    expect(scan(twice).map((f) => f.ruleId)).toEqual(["SL003"]);
  });

  it("survives a crashing rule", () => {
    expect(scan(code, {}, [crashing, everyRoute])).toHaveLength(2);
  });

  it("runs the built-in rules by default", () => {
    expect(scan(code).map((f) => f.ruleId)).toEqual(["SL001"]);
    expect(scan(code, { rules: { SL001: false } })).toEqual([]);
    expect(t.isFile(t.file(t.program([])))).toBe(true);
  });
});

describe("applyEdits", () => {
  const src = "line0\nline1\nline2";
  it("converts positions to offsets", () => {
    expect(offsetAt(src, { line: 1, column: 2 })).toBe(8);
    expect(offsetAt(src, { line: 9, column: 0 })).toBe(src.length);
  });
  it("applies inserts and replacements back to front, keeping insert order and dropping overlaps", () => {
    const out = applyEdits(src, [
      { range: { start: { line: 1, column: 0 }, end: { line: 1, column: 5 } }, newText: "ONE" },
      { range: { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } }, newText: "A" },
      { range: { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } }, newText: "B" },
      { range: { start: { line: 1, column: 2 }, end: { line: 1, column: 3 } }, newText: "overlap" },
    ]);
    expect(out).toBe("ABline0\nONE\nline2");
  });
});
