import { describe, expect, it } from "vitest";
import { closingBrackets, parseCode, pluginsFor } from "../src/parser.js";
import { scan } from "../src/index.js";

describe("pluginsFor", () => {
  it("uses only typescript for .ts so <T>x casts parse", () => {
    expect(pluginsFor("a.ts")).toEqual(["typescript"]);
    expect(pluginsFor("a.mts")).toEqual(["typescript"]);
  });
  it("uses jsx for .js/.jsx and both for .tsx / unknown", () => {
    expect(pluginsFor("a.js")).toEqual(["jsx"]);
    expect(pluginsFor("a.cjs")).toEqual(["jsx"]);
    expect(pluginsFor("a.jsx")).toEqual(["jsx"]);
    expect(pluginsFor("a.tsx")).toEqual(["typescript", "jsx"]);
    expect(pluginsFor()).toEqual(["typescript", "jsx"]);
  });
});

describe("parseCode", () => {
  it("parses ESM, CommonJS and TypeScript", () => {
    expect(parseCode(`import x from "y"; export const a = 1;`)?.recovered).toBe(false);
    expect(parseCode(`const x = require("y"); module.exports = x;`)).not.toBeNull();
    expect(parseCode(`const n = <number>(1 as unknown);`, "a.ts")).not.toBeNull();
  });

  it("parses snippets with top-level return/await", () => {
    expect(parseCode(`const r = await fetch(u); return r;`)).not.toBeNull();
  });

  it("recovers half-typed code with unclosed brackets (user is mid-typing)", () => {
    const code = `const app = express();\napp.get("/x", (req, res) => {\n  res.send(req.query.q`;
    const result = parseCode(code, "a.js");
    expect(result?.recovered).toBe(true);
    // Line numbers must be preserved.
    expect(result?.ast.program.body[1]?.loc?.start.line).toBe(2);
  });

  it("recovers by cutting the broken tail when closing brackets is not enough", () => {
    const code = `const a = 1;\nconst b = 2;\nconst = = = ;\n`;
    const result = parseCode(code, "a.js");
    expect(result?.recovered).toBe(true);
    expect(result?.ast.program.body).toHaveLength(2);
  });

  it("never throws on garbage: it is blanked out and scan() returns no findings", () => {
    expect(parseCode("}}}{{{ ))) @@@ ###", "a.js")?.ast.program.body).toEqual([]);
    expect(scan("}}}{{{ ))) @@@ ###")).toEqual([]);
  });

  it("records recoverable errors without throwing", () => {
    const result = parseCode(`let a = 1; let a = 2;`, "a.js");
    expect(result?.errors.length).toBeGreaterThan(0);
  });
});

describe("closingBrackets", () => {
  it("closes in reverse order and ignores brackets in strings and comments", () => {
    expect(closingBrackets("a({[")).toBe("\n]})");
    expect(closingBrackets(`f("(" + '[' + \`{\`) // (\n/* { */ {`)).toBe("\n}");
    expect(closingBrackets("ok()")).toBe("");
  });
});
