import { describe, expect, it } from "vitest";
import { applyEdits, fixAll, scan, suppressLineEdit } from "../src/index.js";
import { loadFixtures } from "./harness.js";
import { rules } from "../src/rules/index.js";

const ids = (code: string): string[] => scan(code, { filename: "a.js" }).map((f) => f.ruleId);

describe("suppression comments", () => {
  const secret = `const apiKey = "abcd1234efgh";`;
  const eager = `app.get("/x", (req, res) => { eval(req.query.a); res.cookie("a", "b"); });`;

  it("disable-next-line switches off one rule on the next line only", () => {
    expect(
      ids(
        `// shieldlint-disable-next-line SL003\n${secret}\n${secret.replace("apiKey", "dbPassword")}`,
      ),
    ).toEqual(["SL003"]);
    expect(ids(`// shieldlint-disable-next-line SL004\n${secret}`)).toEqual(["SL003"]);
  });

  it("accepts several rules, no rule (= all), block comments and a reason", () => {
    expect(ids(eager)).toEqual(["SL006", "SL011"]);
    expect(ids(`// shieldlint-disable-next-line SL006, SL011\n${eager}`)).toEqual([]);
    expect(ids(`// shieldlint-disable-next-line\n${eager}`)).toEqual([]);
    expect(ids(`/* shieldlint-disable-next-line sl006 */\n${eager}`)).toEqual(["SL011"]);
    expect(ids(`// shieldlint-disable-next-line SL006 -- SL011 is real\n${eager}`)).toEqual([
      "SL011",
    ]);
  });

  it("disable switches a rule off from the comment to the end of the file", () => {
    expect(ids(`${secret}\n/* shieldlint-disable SL003 */\n${secret}\n\n${eager}`)).toEqual([
      "SL003",
      "SL006",
      "SL011",
    ]);
    expect(ids(`/* shieldlint-disable */\n${secret}\n${eager}`)).toEqual([]);
  });

  it("ignores similar words and text inside strings", () => {
    expect(ids(`// shieldlint-disabled SL003\n${secret}`)).toEqual(["SL003"]);
    expect(ids(`const s = "// shieldlint-disable SL003";\n${secret}`)).toEqual(["SL003"]);
  });

  it("suppressLineEdit adds a comment with the line's indentation, or extends an existing one", () => {
    let code = `function f() {\n  ${eager}\n}`;
    code = applyEdits(code, [suppressLineEdit(code, 1, "SL006")!]);
    expect(code).toContain(`\n  // shieldlint-disable-next-line SL006\n  app.get`);
    expect(ids(code)).toEqual(["SL011"]);
    code = applyEdits(code, [suppressLineEdit(code, 2, "SL011")!]);
    expect(code).toContain("// shieldlint-disable-next-line SL006, SL011\n");
    expect(ids(code)).toEqual([]);
  });

  it("suppressLineEdit refuses to write into a template literal or JSX text", () => {
    const tpl = "app.get('/', (req, res) => {\n  res.send(`a\n  ${eval(req.query.x)}`);\n});";
    expect(scan(tpl, { filename: "a.js" })[0]?.range.start.line).toBe(2);
    expect(suppressLineEdit(tpl, 2, "SL006")).toBeNull();
    expect(suppressLineEdit(tpl, 1, "SL006")).not.toBeNull();
    expect(suppressLineEdit("const a = (\n<p>\n{x}\n</p>);", 2, "SL006", "a.jsx")).toBeNull();
  });
});

describe("fixAll", () => {
  it("fixes everything that is safe and leaves behaviour changes alone", () => {
    const code = `const express = require("express");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const app = express();
app.get("/", (req, res) => { res.cookie("a", "b"); res.end(); });
app.use(express.json());
app.use(cors({ origin: true, credentials: true }));
app.use(helmet());
const JWT_SECRET = "abcd1234efgh";
const check = (t) => jwt.verify(t, JWT_SECRET);
app.use((err, req, res, next) => {
  res.status(500).send(err.stack);
});
`;
    const result = fixAll(code, { filename: "a.js" });
    expect(result.fixed.map((f) => f.ruleId).sort()).toEqual([
      "SL010",
      "SL011",
      "SL012",
      "SL013",
      "SL015",
    ]);
    expect(result.code).toBe(`const express = require("express");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const app = express();
app.use(helmet());
app.get("/", (req, res) => { res.cookie("a", "b", { httpOnly: true, secure: true, sameSite: "lax" }); res.end(); });
app.use(express.json({ limit: "100kb" }));
app.use(cors({ origin: true, credentials: true }));
const JWT_SECRET = "abcd1234efgh";
const check = (t) => jwt.verify(t, JWT_SECRET, { algorithms: ["HS256"] });
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send("Internal server error");
});
`);
    expect(ids(result.code)).toEqual(["SL009", "SL003"]);
  });

  it("applies fixes that conflict in separate rounds (one options object, two cookies)", () => {
    const code = `const o = { maxAge: 1 };\nexports.a = (req, res) => { res.cookie("a", "1", o); res.cookie("b", "2", o); };`;
    const { code: out } = fixAll(code, { filename: "a.js" });
    expect(out).toContain(
      `const o = { maxAge: 1, httpOnly: true, secure: true, sameSite: "lax" };`,
    );
    expect(ids(out)).toEqual([]);
  });

  it("respects suppressions and disabled rules", () => {
    const code = `exports.a = (req, res) => {\n  // shieldlint-disable-next-line SL011\n  res.cookie("a", "1");\n  res.cookie("b", "2");\n};`;
    expect(fixAll(code).fixed).toHaveLength(1);
    expect(fixAll(code, { rules: { SL011: false } })).toEqual({ code, fixed: [] });
  });

  it("never touches secrets: they are fixed one at a time", () => {
    const code = `const apiKey = "abcd1234efgh";\nconst jwtSecret = process.env.JWT_SECRET || "abcd1234efgh";`;
    expect(scan(code).map((f) => f.fix?.excludeFromFixAll)).toEqual([true, true]);
    expect(fixAll(code)).toEqual({ code, fixed: [] });
  });

  it("gives parseable code with nothing left to fix on every vulnerable fixture", () => {
    for (const rule of rules) {
      for (const fx of loadFixtures(`${rule.id}/vulnerable`)) {
        const { code } = fixAll(fx.code, { filename: fx.filename });
        const left = scan(code, { filename: fx.filename }).filter(
          (f) => f.fix && !f.fix.excludeFromFixAll,
        );
        expect(
          left.map((f) => f.ruleId),
          fx.filename,
        ).toEqual([]);
      }
    }
  });
});
