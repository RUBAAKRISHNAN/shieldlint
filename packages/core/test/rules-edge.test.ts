import { describe, expect, it } from "vitest";
import { applyEdits, scan, type Finding } from "../src/index.js";
import { isSecretName } from "../src/rules/sl003-hardcoded-secrets.js";
import { words } from "../src/rules/helpers.js";

const only = (id: string, code: string, filename = "app.js"): Finding[] =>
  scan(code, { filename }).filter((f) => f.ruleId === id);
const fixed = (f: Finding | undefined, code: string): string =>
  applyEdits(code, f?.fix?.edits ?? []);

describe("SL001 edge cases", () => {
  it("reuses an existing websec stack instead of creating a second one", () => {
    const code = `const express = require("express");\nconst { websec } = require("websec-kit");\nconst app = express();\nconst security = websec();\napp.get("/", h);`;
    const [f] = only("SL001", code);
    expect(f?.fix?.title).toBe("Use the websec-kit stack on app");
    expect(fixed(f, code)).toContain("const security = websec();\napp.use(security);\napp.get");
  });

  it("uses a namespace import and picks a free variable name", () => {
    const code = `import express from "express";\nimport * as wk from "websec-kit";\nconst security = 1;\nconst app = express();`;
    const out = fixed(only("SL001", code)[0], code);
    expect(out).toContain("const securityStack = wk.websec({");
    expect(out).not.toContain('from "websec-kit";\nimport');
  });

  it("offers no fix when the name `websec` is already taken by something else", () => {
    const code = `const express = require("express");\nconst websec = 42;\nconst app = express();`;
    const [f] = only("SL001", code);
    expect(f).toBeDefined();
    expect(f?.fix).toBeUndefined();
  });

  it("adds the import at the top when there is no import line", () => {
    const code = `const app = require("express")();`;
    expect(
      fixed(only("SL001", code)[0], code).startsWith(
        `const { websec } = require("websec-kit");\nconst app`,
      ),
    ).toBe(true);
  });

  it("adds the import after the last line when the imports end the file", () => {
    const code = `const express = require("express"); const app = express();`;
    const out = fixed(only("SL001", code)[0], code);
    expect(out.split("\n").slice(0, 2)).toEqual([
      code,
      `const { websec } = require("websec-kit");`,
    ]);
    expect(scan(out).filter((f) => f.ruleId === "SL001")).toEqual([]);
  });

  it("does not report inferred apps (passed in from another file)", () => {
    expect(only("SL001", `module.exports = (app) => { app.get("/", h); };`)).toEqual([]);
  });
});

describe("SL001 starter config", () => {
  const code = `const express = require("express");\nconst app = express();\napp.get("/", h);\n`;
  const [f] = only("SL001", code);

  it("inserts websec with a CORS allow-list from env and TODO comments", () => {
    const out = fixed(f, code);
    expect(out).toContain(
      `const security = websec({\n  cors: { origins: process.env.CORS_ORIGINS?.split(",") ?? [] },\n});\napp.use(security);`,
    );
    expect(out).toContain("x-csrf-token");
    expect(out).toContain('app.get("/csrf-token", security.csrfRoute())');
    expect(out).toMatch(/TODO: in production set SESSION_SECRET, CSRF_SECRET and JWT_SECRET/);
    expect(out).toMatch(/TODO: set CORS_ORIGINS/);
  });

  it("is not preferred and is excluded from Fix all, because it changes app behaviour", () => {
    expect(f?.fix).toMatchObject({ isPreferred: false, excludeFromFixAll: true });
  });
});

describe("SL002 edge cases", () => {
  it("reports info with an authLimiter() fix when only websec's global limit applies", () => {
    const code = `const { websec } = require("websec-kit");\nconst app = express();\nconst security = websec();\napp.use(security);\napp.post("/login", h);`;
    const [f] = only("SL002", code);
    expect(f).toMatchObject({ severity: "info" });
    expect(f?.message).toContain("global limit");
    expect(f?.fix?.isPreferred).toBeUndefined(); // a focused, safe fix: preferred, in Fix all
    expect(fixed(f, code)).toContain(`app.post("/login", security.authLimiter(), h);`);
  });

  it("uses the static helper after an inline app.use(websec())", () => {
    const code = `import { websec } from "websec-kit";\nconst app = express();\napp.use(websec());\napp.post("/signup", h);`;
    const [f] = only("SL002", code);
    expect(f?.severity).toBe("info");
    expect(fixed(f, code)).toContain(`app.post("/signup", websec.authLimiter(), h);`);
  });

  it("treats a websec stack registered after the route as no limiter at all", () => {
    const code = `const { websec } = require("websec-kit");\nconst app = express();\napp.post("/login", h);\napp.use(websec());`;
    expect(only("SL002", code)[0]?.severity).toBe("error");
  });

  it("marks the 'add websec-kit and authLimiter' fix as a behaviour change", () => {
    const code = `const app = express();\napp.use(helmet());\napp.post("/login", h);`;
    expect(only("SL002", code)[0]?.fix).toMatchObject({
      isPreferred: false,
      excludeFromFixAll: true,
    });
  });

  it("reports info for a router whose only cover is the app's websec stack", () => {
    const code = `const { websec } = require("websec-kit");\nconst app = express();\nconst auth = express.Router();\nauth.post("/login", h);\napp.use(websec());\napp.use("/auth", auth);`;
    expect(only("SL002", code)[0]?.severity).toBe("info");
  });

  it("honours extra auth route names from settings", () => {
    const code = `const app = express();\napp.use(helmet());\napp.post("/magic-link", h);`;
    expect(only("SL002", code)).toEqual([]);
    expect(scan(code, { extraAuthRoutes: ["/magic-link"] }).some((f) => f.ruleId === "SL002")).toBe(
      true,
    );
  });

  it("treats extra route names as plain text, whatever the user types", () => {
    const code = `const app = express();\napp.use(helmet());\napp.post("/auth/magic(x)", h);`;
    const hit = (extraAuthRoutes: string[]): boolean =>
      scan(code, { extraAuthRoutes }).some((f) => f.ruleId === "SL002");
    expect(hit(["/auth/Magic(x)/"])).toBe(true);
    expect(hit(["magic("])).toBe(false);
    expect(hit(["", " ", "/", ".*"])).toBe(false);
  });

  it("counts an app-level limiter registered before the route, not after", () => {
    const before = `const app = express();\napp.use(rateLimit({}));\napp.post("/login", h);`;
    const after = `const app = express();\napp.post("/login", h);\napp.use(rateLimit({}));`;
    expect(only("SL002", before)).toEqual([]);
    expect(only("SL002", after)).toHaveLength(1);
  });

  it("is unsure (warning, no fix, suggestion) for a router mounted elsewhere", () => {
    const [f] = only("SL002", `const r = require("express").Router();\nr.post("/login", h);`);
    expect(f).toMatchObject({ severity: "warning" });
    expect(f?.fix).toBeUndefined();
    expect(f?.suggestion).toContain("security.authLimiter()");
  });

  it("checks routers mounted in the same file without a limiter", () => {
    const code = `const app = express();\nconst auth = express.Router();\nauth.post("/login", h);\napp.use("/auth", auth);`;
    expect(only("SL002", code)[0]?.severity).toBe("error");
  });
});

describe("SL003 edge cases", () => {
  it("recognises secret-like names by their last word", () => {
    expect(words("JWT_SECRET")).toEqual(["jwt", "secret"]);
    expect(words("githubAPIKey")).toEqual(["github", "api", "key"]);
    for (const n of [
      "jwtSecret",
      "DB_PASSWORD",
      "apiKey",
      "privateKey",
      "client_secret",
      "accessToken",
    ]) {
      expect(isSecretName(n), n).toBe(true);
    }
    for (const n of ["passwordField", "TOKEN_HEADER", "tokenType", "secretName", "keyName"]) {
      expect(isSecretName(n), n).toBe(false);
    }
  });

  it("reports member assignments and lowers severity in test files", () => {
    const code = `config.auth.apiKey = "abcd1234efgh";`;
    const [f] = only("SL003", code);
    expect(fixed(f, code)).toBe(`config.auth.apiKey = process.env.AUTH_API_KEY;`);
    expect(only("SL003", code, "auth.test.js")[0]?.severity).toBe("info");
  });

  it("reports a key embedded in a longer string without offering a fix", () => {
    const [f] = only("SL003", `const url = "https://api.example.com/?key=AKIAIOSFODNN7EXAMPLE";`);
    expect(f?.message).toContain("AWS access key");
    expect(f?.fix).toBeUndefined();
  });
});

describe("SL004 edge cases", () => {
  it("ignores query() calls whose string does not look like SQL", () => {
    expect(
      only("SL004", `app.get("/", (req, res) => { es.query("posts " + req.query.q); });`),
    ).toEqual([]);
  });
  it("finds taint through destructured handler parameters", () => {
    const code = `app.get("/", async ({ query: { id } }, res) => { await db.query(\`DELETE FROM t WHERE id = \${id}\`); });`;
    expect(only("SL004", code)).toHaveLength(1);
  });
});

describe("SL010 edge cases", () => {
  it("offers no move fix when the middleware uses a variable declared after the first route", () => {
    const code = `const app = express();\napp.get("/", h);\nconst limiter = rateLimit({});\napp.use(limiter);`;
    const [f] = only("SL010", code);
    expect(f).toBeDefined();
    expect(f?.fix).toBeUndefined();
  });
  it("offers no move fix when the middleware shares its line with other code", () => {
    const [f] = only(
      "SL010",
      `const app = express();\napp.get("/", h);\napp.use(helmet()); app.listen(1);`,
    );
    expect(f?.fix).toBeUndefined();
  });
  it("keeps several moved middleware in their original order", () => {
    let code = `const app = express();\napp.get("/", h);\napp.use(helmet());\napp.use(rateLimit({}));\n`;
    for (let i = 0; i < 3; i++) {
      const f = only("SL010", code).find((x) => x.fix);
      if (!f) break;
      code = applyEdits(code, f.fix!.edits);
    }
    expect(code).toBe(
      `const app = express();\napp.use(helmet());\napp.use(rateLimit({}));\napp.get("/", h);\n`,
    );
  });
});
