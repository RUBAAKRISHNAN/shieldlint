import { describe, expect, it } from "vitest";
import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { ScanContext } from "../src/context.js";
import { parseCode } from "../src/parser.js";
import { loadFixtures } from "./harness.js";

function contextFor(code: string, filename = "test.js"): ScanContext {
  const parsed = parseCode(code, filename);
  if (!parsed) throw new Error("parse failed");
  return new ScanContext(code, parsed, { filename });
}

const [appFixture] = loadFixtures("context").filter((f) => f.name === "app.js");
const [esmFixture] = loadFixtures("context").filter((f) => f.name === "esm.ts");

/** Taint state of every variable declared in the file, by name. */
function taintByName(ctx: ScanContext): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  ctx.program.traverse({
    VariableDeclarator(p) {
      for (const name of Object.keys(t.getBindingIdentifiers(p.node.id))) {
        out[name] = ctx.isTaintedNode(t.identifier(name), p.scope);
      }
    },
  });
  return out;
}

describe("ScanContext: CommonJS app", () => {
  const ctx = contextFor(appFixture!.code, appFixture!.filename);

  it("detects module style and imports", () => {
    expect(ctx.module.style).toBe("cjs");
    expect(ctx.module.imports.get("helmet")).toEqual({ source: "helmet", imported: "*" });
    expect(ctx.module.imports.get("Router")).toEqual({ source: "express", imported: "Router" });
    // Insert new requires after the last top-level require (line index 3 = 4th line).
    expect(ctx.module.importInsertLine).toBe(3);
  });

  it("finds the app and both routers", () => {
    expect(ctx.apps.map((a) => [a.name, a.kind, a.inferred])).toEqual([
      ["app", "app", false],
      ["router", "router", false],
      ["admin", "router", false],
    ]);
  });

  it("lists middleware in order with mount paths", () => {
    expect(
      ctx.middleware.map((m) => [m.target, m.mountPath, ctx.describe(m.args[0]!)?.name]),
    ).toEqual([
      ["app", null, "helmet"],
      ["app", null, "express.json"],
      ["app", "/admin", "express.Router"], // followed through `const admin = express.Router()`
      ["app", null, undefined], // inline error handler has no callee
    ]);
    expect(ctx.describe(ctx.middleware[0]!.args[0]!)?.module).toBe("helmet");
  });

  it("lists routes, ignores app.get(setting) and handles app.route() chains", () => {
    expect(ctx.routes.map((r) => [r.target, r.method, r.path, r.viaRouteChain])).toEqual([
      ["app", "get", "/early", false],
      ["app", "post", "/login", false],
      ["router", "get", "/users/:id", false],
      ["app", "post", "/items", true],
      ["app", "get", "/items", true],
    ]);
  });

  it("knows a route registered before middleware comes first in source order", () => {
    expect(ctx.routes[0]!.start).toBeLessThan(ctx.middleware[0]!.start);
  });

  it("finds handlers, including named functions and error handlers", () => {
    const login = ctx.routes.find((r) => r.path === "/login")!;
    const fn = ctx.resolveFunction(login.args[0]!);
    expect(fn?.isFunctionDeclaration() && fn.node.id?.name).toBe("loginHandler");
    expect(ctx.handlerFor(fn!.node)?.reqName).toBe("req");

    const errorHandlers = ctx.handlers.filter((h) => h.isErrorHandler);
    expect(errorHandlers).toHaveLength(1);
    expect(errorHandlers[0]).toMatchObject({
      errName: "err",
      reqName: "req",
      resName: "res",
      nextName: "next",
    });
  });

  it("tracks tainted values through aliases and string building", () => {
    expect(taintByName(ctx)).toMatchObject({
      id: true, // const { id } = req.params
      q: true, // const q = req.query.q
      name: true, // req.body.user.name.trim()
      safe: false, // Number(...) sanitises
      sql: true, // "..." + id
      tpl: true, // `...${q}...`
      body: true, // const { body } = req
      user: true, // body.username
      app: false,
      router: false,
    });
  });
});

describe("ScanContext: ESM + TypeScript", () => {
  const ctx = contextFor(esmFixture!.code, esmFixture!.filename);

  it("detects ESM and express imports", () => {
    expect(ctx.module.style).toBe("esm");
    expect(ctx.module.imports.get("express")).toEqual({ source: "express", imported: "default" });
    expect(ctx.module.importInsertLine).toBe(2);
  });

  it("finds Router() from a named import", () => {
    expect(ctx.apps.map((a) => [a.name, a.kind])).toEqual([
      ["app", "app"],
      ["api", "router"],
    ]);
  });

  it("taints destructured request parameters through `as` casts", () => {
    expect(taintByName(ctx)).toMatchObject({ file: true, data: false });
    let downloadTainted = false;
    ctx.program.traverse({
      ConditionalExpression(p: NodePath<t.ConditionalExpression>) {
        downloadTainted = ctx.isTainted(p.get("test"));
      },
    });
    expect(downloadTainted).toBe(true);
  });
});

describe("ScanContext: edge cases", () => {
  it("infers app/router by name when the file receives it from elsewhere", () => {
    const ctx = contextFor(
      `module.exports = (app) => { app.post("/signup", (req, res) => res.send(1)); };`,
    );
    expect(ctx.apps).toEqual([expect.objectContaining({ name: "app", inferred: true })]);
    expect(ctx.routes).toHaveLength(1);
  });

  it("does not treat a non-Express app as Express", () => {
    const ctx = contextFor(
      `const fastify = require("fastify"); const app = fastify(); app.get("/x", h);`,
    );
    expect(ctx.apps).toEqual([]);
    expect(ctx.routes).toEqual([]);
  });

  it("recognises controller functions by their (req, res) parameters", () => {
    const ctx = contextFor(
      `exports.show = async (req, res) => { const id = req.params.id; db.query("x" + id); };`,
    );
    expect(ctx.handlers).toHaveLength(1);
    expect(taintByName(ctx).id).toBe(true);
  });

  it("follows wrappers like asyncHandler(fn)", () => {
    const ctx = contextFor(
      `const app = express(); app.get("/a", asyncHandler(async ({ query }, res) => { const term = query.term; }));`,
    );
    expect(taintByName(ctx).term).toBe(true);
  });

  it("taints assignments and passthrough calls, but not other variables with the same name", () => {
    const ctx = contextFor(`
      const id = 42;
      app.get("/a", (req, res) => {
        let id;
        id = req.query.id;
        const p = path.join(__dirname, id);
        const b = path.basename(id);
        const h = req.get("x-forwarded-for");
      });`);
    const seen: Record<string, boolean[]> = {};
    ctx.program.traverse({
      VariableDeclarator(p) {
        if (t.isIdentifier(p.node.id)) {
          (seen[p.node.id.name] ??= []).push(ctx.isTaintedNode(p.node.id, p.scope));
        }
      },
    });
    expect(seen).toEqual({ id: [false, true], p: [true], b: [false], h: [true] });
  });

  it("converts locations to 0-based ranges and reads source text and indentation", () => {
    const ctx = contextFor(`const app = express();\n  app.use(helmet());`);
    const mw = ctx.middleware[0]!;
    expect(ctx.toRange(mw.call.node)).toEqual({
      start: { line: 1, column: 2 },
      end: { line: 1, column: 19 },
    });
    expect(ctx.text(mw.call.node)).toBe("app.use(helmet())");
    expect(ctx.indentOf(mw.call.node)).toBe("  ");
  });

  it("picks ESM for an import-less .ts file and CommonJS for an import-less .js file", () => {
    expect(contextFor(`const a = 1;`, "x.ts").module.style).toBe("esm");
    expect(contextFor(`const a = 1;`, "x.js").module.style).toBe("cjs");
  });
});

describe("ScanContext: node indexes", () => {
  it("collects calls, declarators, assignments and properties in one pass", () => {
    const ctx = contextFor(`const a = f(); let b; b = new X({ k: 1 }); class C { secret = "x"; }`);
    expect(ctx.calls.map((c) => ctx.text(c.node))).toEqual(["f()"]);
    expect(ctx.newExpressions).toHaveLength(1);
    expect(ctx.declarators.map((d) => ctx.text(d.node.id))).toEqual(["a", "b"]);
    expect(ctx.assignments).toHaveLength(1);
    expect(ctx.properties.map((p) => ctx.text(p.node.key))).toEqual(["k", "secret"]);
  });
});
