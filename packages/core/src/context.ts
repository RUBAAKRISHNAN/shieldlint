/**
 * The context model: everything rules need to know about one file, computed once.
 *
 *  - module:     ESM or CommonJS, what is imported/required, where to add a new import
 *  - apps:       Express apps and routers (`const app = express()`, `express.Router()`)
 *  - middleware: every `x.use(...)` on an app/router, in source order
 *  - routes:     every `x.get/post/...(path, ...handlers)` and `x.route(path).get(...)`
 *  - handlers:   functions that receive (req, res[, next]) or (err, req, res, next)
 *  - taint:      which values come from the request (req.body/query/params/headers/cookies)
 *
 * We walk the AST with @babel/traverse because it gives us *scopes*: for any identifier,
 * `path.scope.getBinding(name)` returns the one declaration it refers to. Taint is stored
 * per Binding, so two different variables that both happen to be called `id` never mix.
 */
import traverse, { Scope, type Binding, type NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { ParseResult } from "./parser.js";
import type { Range, ScanOptions } from "./types.js";

export const ROUTE_METHODS = new Set([
  "get",
  "post",
  "put",
  "delete",
  "patch",
  "all",
  "options",
  "head",
]);

/** Properties of `req` whose contents an attacker controls. */
export const REQUEST_SOURCES = new Set([
  "body",
  "query",
  "params",
  "headers",
  "cookies",
  "signedCookies",
]);

/**
 * Taint is a bitmask: which part of the request a value came from, plus OBJECT when it may
 * still be an object or array. `req.params.id` is always a string, but `req.body.email` can
 * be `{ "$ne": null }`, which is what makes NoSQL injection possible. 0 means "clean".
 */
export const TAINT = {
  body: 1,
  query: 2,
  params: 4,
  headers: 8,
  cookies: 16,
  OBJECT: 32,
} as const;

const SOURCE_MASK: Record<string, number> = {
  body: TAINT.body | TAINT.OBJECT,
  query: TAINT.query | TAINT.OBJECT,
  params: TAINT.params,
  headers: TAINT.headers,
  cookies: TAINT.cookies,
  signedCookies: TAINT.cookies,
};

/** Passthrough methods that also exist on arrays, so the result may still hold objects. */
const ARRAY_METHODS = new Set(["slice", "concat", "at"]);

/** String methods that keep user input dangerous (they don't sanitise it). */
const PASSTHROUGH_METHODS = new Set([
  "trim",
  "trimStart",
  "trimEnd",
  "toLowerCase",
  "toUpperCase",
  "toString",
  "slice",
  "substring",
  "substr",
  "concat",
  "split",
  "join",
  "normalize",
  "padStart",
  "padEnd",
  "at",
]);

/** Function calls whose result is still attacker-controlled. `path.basename` is NOT here: it sanitises. */
const PASSTHROUGH_CALLS = new Set([
  "String",
  "JSON.parse",
  "decodeURIComponent",
  "decodeURI",
  "path.join",
  "path.resolve",
  "path.normalize",
]);

export type FunctionPath = NodePath<t.Function>;

export interface ExpressObject {
  name: string;
  kind: "app" | "router";
  /** The declaration (`const app = express()`), or null when inferred from usage. */
  declaration: t.VariableDeclarator | t.AssignmentExpression | null;
  /** True when we guessed from the name (`app`, `router`) because no `express()` call was found. */
  inferred: boolean;
}

export interface MiddlewareUse {
  target: string;
  targetKind: "app" | "router";
  /** Mount path if the first argument is a string (`app.use("/api", ...)`). */
  mountPath: string | null;
  /** The middleware arguments (mount path excluded). */
  args: NodePath<t.Expression>[];
  call: NodePath<t.CallExpression>;
  /** The whole statement, for fixes that move it. Null if the call is nested in an expression. */
  statement: NodePath<t.ExpressionStatement> | null;
  /** Character offset; used to compare order with routes. */
  start: number;
}

export interface Route {
  target: string;
  targetKind: "app" | "router";
  method: string;
  /** The literal path, or null if it is computed (`app.get(PATHS.login, ...)`). */
  path: string | null;
  pathNode: NodePath<t.Node> | null;
  /** All arguments after the path: middleware first, the final handler last. */
  args: NodePath<t.Expression>[];
  call: NodePath<t.CallExpression>;
  /** True for `app.route("/x").get(...)`. */
  viaRouteChain: boolean;
  start: number;
}

export interface Handler {
  fn: FunctionPath;
  reqName: string | null;
  resName: string | null;
  nextName: string | null;
  errName: string | null;
  isErrorHandler: boolean;
}

export interface ModuleImport {
  /** Module specifier, e.g. "express" or "websec-kit". */
  source: string;
  /** "default", "*" (namespace / whole require()) or the named export. */
  imported: string;
}

export interface ModuleInfo {
  style: "esm" | "cjs";
  /** Local name -> where it came from. */
  imports: Map<string, ModuleImport>;
  /** 0-based line where a new import/require should be inserted. */
  importInsertLine: number;
}

export interface CalleeInfo {
  /** Dotted callee text: "helmet", "express.json", "websec.rateLimit". */
  name: string;
  /** Module the root identifier was imported from, if any. */
  module: string | null;
  /** The export it was imported as ("default", "*", or a named export like "rateLimit"). */
  imported: string | null;
}

export class ScanContext {
  readonly lines: string[];
  readonly module: ModuleInfo;
  readonly apps: ExpressObject[] = [];
  readonly middleware: MiddlewareUse[] = [];
  readonly routes: Route[] = [];
  readonly handlers: Handler[] = [];
  readonly program: NodePath<t.Program>;

  /*
   * Node indexes filled during the single main traversal. Rules read these lists instead of
   * traversing the AST again: one scoped Babel traversal is the most expensive part of a scan.
   */
  /** Every call expression (`foo()`, `a.b()`), in source order. */
  readonly calls: NodePath<t.CallExpression>[] = [];
  /** Every `new X()` expression. */
  readonly newExpressions: NodePath<t.NewExpression>[] = [];
  /** Every `const/let/var x = ...` declarator. */
  readonly declarators: NodePath<t.VariableDeclarator>[] = [];
  /** Every assignment `a = b`, `a.b = c`. */
  readonly assignments: NodePath<t.AssignmentExpression>[] = [];
  /** Every object literal property `{ key: value }` and class property. */
  readonly properties: NodePath<t.ObjectProperty | t.ClassProperty>[] = [];

  /** Bindings that hold the request object (`req` in each handler). */
  private readonly requestBindings = new Set<Binding>();
  /** Bindings that hold user input (`const { id } = req.params`). */
  private readonly taintedBindings = new Map<Binding, number>();
  private readonly handlerByNode = new Map<t.Node, Handler>();

  constructor(
    readonly code: string,
    readonly parsed: ParseResult,
    readonly options: ScanOptions = {},
  ) {
    this.lines = code.split("\n");
    this.program = getProgramPath(parsed.ast);
    this.module = collectModuleInfo(this.program, options.filename);
    this.collectExpressObjects();
    this.collectAll();
  }

  get ast(): t.File {
    return this.parsed.ast;
  }

  // ---------------------------------------------------------------------------
  // Small helpers used by rules
  // ---------------------------------------------------------------------------

  /** Convert a Babel node location (1-based lines) to our 0-based Range. */
  toRange(node: t.Node): Range {
    const loc = node.loc;
    if (!loc) return { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } };
    return {
      start: { line: loc.start.line - 1, column: loc.start.column },
      end: { line: loc.end.line - 1, column: loc.end.column },
    };
  }

  text(node: t.Node): string {
    return this.code.slice(node.start ?? 0, node.end ?? 0);
  }

  /** Leading whitespace of the line a node starts on; used to indent inserted code. */
  indentOf(node: t.Node): string {
    const line = this.lines[(node.loc?.start.line ?? 1) - 1] ?? "";
    return line.match(/^\s*/)?.[0] ?? "";
  }

  isApp(name: string): ExpressObject | undefined {
    return this.apps.find((a) => a.name === name);
  }

  handlerFor(fn: t.Node): Handler | undefined {
    return this.handlerByNode.get(fn);
  }

  /** The closest enclosing request handler of a path, if any. */
  enclosingHandler(path: NodePath): Handler | undefined {
    let fn: NodePath | null = path.getFunctionParent();
    while (fn) {
      const h = this.handlerByNode.get(fn.node);
      if (h) return h;
      fn = fn.parentPath?.getFunctionParent() ?? null;
    }
    return undefined;
  }

  /**
   * Describe what a call or middleware expression is: `helmet()` -> {name:"helmet", module:"helmet"}.
   * Identifiers are followed through `const` bindings, so `const limiter = rateLimit({...});
   * app.use(limiter)` is described as `rateLimit`.
   */
  describe(path: NodePath<t.Node>, depth = 0): CalleeInfo | null {
    const node = path.node;
    if (depth > 4) return null;
    if (t.isIdentifier(node)) {
      // Stop at imports (`const helmet = require("helmet")`), otherwise follow `const x = ...`.
      const imp = this.module.imports.get(node.name);
      if (imp) return { name: node.name, module: imp.source, imported: imp.imported };
      const binding = path.scope.getBinding(node.name);
      if (binding?.path.isVariableDeclarator()) {
        const init = binding.path.get("init");
        if (init.node) return this.describe(init as NodePath<t.Node>, depth + 1);
      }
      return { name: node.name, module: null, imported: null };
    }
    // `require("helmet")` used inline, e.g. `app.use(require("helmet")())`.
    if (isRequireOf(node)) {
      const source = ((node as t.CallExpression).arguments[0] as t.StringLiteral).value;
      return { name: source, module: source, imported: "*" };
    }
    if (t.isCallExpression(node) || t.isNewExpression(node)) {
      return this.describe(
        (path as NodePath<t.CallExpression>).get("callee") as NodePath<t.Node>,
        depth,
      );
    }
    if (t.isAwaitExpression(node)) {
      return this.describe((path as NodePath<t.AwaitExpression>).get("argument"), depth);
    }
    const dotted = memberName(node);
    if (dotted) {
      const root = dotted.split(".")[0] ?? "";
      const imp = this.module.imports.get(root) ?? this.localRequire(root, path.scope);
      return { name: dotted, module: imp?.source ?? null, imported: imp?.imported ?? null };
    }
    return null;
  }

  /** `const cp = require("child_process")` written inside a function instead of at the top. */
  private localRequire(name: string, scope: Scope): ModuleImport | undefined {
    const decl = scope.getBinding(name)?.path;
    const init = decl?.isVariableDeclarator() ? decl.node.init : null;
    if (!init || !isRequireOf(init)) return undefined;
    const source = ((init as t.CallExpression).arguments[0] as t.StringLiteral).value;
    return { source, imported: "*" };
  }

  /**
   * Resolve a route/middleware argument to the function that runs:
   *   inline functions, named functions (`app.get("/", getUser)`),
   *   and wrappers such as `asyncHandler(async (req, res) => {...})`.
   */
  resolveFunction(path: NodePath<t.Node>, depth = 0): FunctionPath | null {
    if (depth > 4) return null;
    if (path.isFunction()) return path;
    if (path.isIdentifier()) {
      const binding = path.scope.getBinding(path.node.name);
      if (!binding) return null;
      if (binding.path.isFunctionDeclaration()) return binding.path;
      if (binding.path.isVariableDeclarator()) {
        const init = binding.path.get("init");
        return init.node ? this.resolveFunction(init as NodePath<t.Node>, depth + 1) : null;
      }
      return null;
    }
    if (path.isCallExpression()) {
      const args = path.get("arguments");
      const last = args[args.length - 1];
      return last ? this.resolveFunction(last as NodePath<t.Node>, depth + 1) : null;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Taint tracking
  // ---------------------------------------------------------------------------

  /** True if the expression is `req` itself (a request parameter of a handler). */
  isRequestObject(node: t.Node, scope: Scope): boolean {
    if (!t.isIdentifier(node)) return false;
    const binding = scope.getBinding(node.name);
    return binding !== undefined && this.requestBindings.has(binding);
  }

  /** Mask of a direct request source: `req.body`, `req.query.q`, `req.get("x")`; 0 otherwise. */
  private requestSource(node: t.Node, scope: Scope): number {
    node = unwrap(node);
    if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
      if (this.isRequestObject(node.object, scope)) {
        const prop = propertyName(node);
        return prop !== null && REQUEST_SOURCES.has(prop) ? (SOURCE_MASK[prop] ?? 0) : 0;
      }
      return this.requestSource(node.object, scope);
    }
    if (t.isCallExpression(node) || t.isOptionalCallExpression(node)) {
      const callee = node.callee;
      if (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) {
        const prop = propertyName(callee);
        if ((prop === "get" || prop === "header") && this.isRequestObject(callee.object, scope))
          return TAINT.headers;
      }
    }
    return 0;
  }

  /**
   * Does this expression carry user input? Follows simple aliases and string building:
   * `req.query.q`, `id` (from `const { id } = req.params`), `"SELECT " + id`, `` `x ${id}` ``.
   * Deliberately simple and intra-function: no calls into other functions are followed,
   * and unknown calls (`Number(id)`, `sanitize(id)`) are treated as clean.
   */
  isTainted(path: NodePath<t.Node>): boolean {
    return this.isTaintedNode(path.node, path.scope);
  }

  isTaintedNode(node: t.Node | null | undefined, scope: Scope): boolean {
    return this.taintOf(node, scope) !== 0;
  }

  /** The taint bitmask (see TAINT) of an expression. */
  taintOf(node: t.Node | null | undefined, scope: Scope, depth = 0): number {
    if (!node || depth > 25) return 0;
    node = unwrap(node);
    const next = (n: t.Node | null | undefined): number => this.taintOf(n, scope, depth + 1);
    const any = (nodes: (t.Node | null | undefined)[]): number =>
      nodes.reduce((mask, n) => mask | next(t.isSpreadElement(n) ? n.argument : n), 0);
    const asString = (mask: number): number => mask & ~TAINT.OBJECT;

    const direct = this.requestSource(node, scope);
    if (direct) return direct;
    switch (node.type) {
      case "Identifier": {
        const binding = scope.getBinding(node.name);
        return (binding && this.taintedBindings.get(binding)) ?? 0;
      }
      case "MemberExpression":
      case "OptionalMemberExpression":
        return next(node.object);
      case "TemplateLiteral":
        return asString(any(node.expressions));
      case "BinaryExpression":
        return node.operator === "+" ? asString(any([node.left, node.right])) : 0;
      case "LogicalExpression":
        return any([node.left, node.right]);
      case "ConditionalExpression":
        return any([node.consequent, node.alternate]);
      case "AssignmentExpression":
        return next(node.right);
      case "SequenceExpression":
        return next(node.expressions[node.expressions.length - 1]);
      case "ObjectExpression":
        return any(node.properties.map((p) => (t.isObjectProperty(p) ? p.value : p)));
      case "ArrayExpression":
        return any(node.elements);
      case "CallExpression":
      case "OptionalCallExpression": {
        const callee = node.callee;
        if (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) {
          const method = propertyName(callee);
          const mask = method && PASSTHROUGH_METHODS.has(method) ? next(callee.object) : 0;
          if (mask) return ARRAY_METHODS.has(method ?? "") ? mask : asString(mask);
        }
        const name = this.passthroughName(callee);
        if (name === null) return 0;
        const mask = any(node.arguments);
        return mask && name === "JSON.parse" ? mask | TAINT.OBJECT : asString(mask);
      }
      default:
        return 0;
    }
  }

  /** `path.join`, also when imported as `import { join } from "node:path"`; null if not passthrough. */
  private passthroughName(callee: t.Node): string | null {
    let name = memberName(callee);
    const imp = name ? this.module.imports.get(name) : undefined;
    if (imp && /^(node:)?path$/.test(imp.source)) name = `path.${imp.imported}`;
    return name !== null && PASSTHROUGH_CALLS.has(name) ? name : null;
  }

  // ---------------------------------------------------------------------------
  // Collection passes (run once in the constructor)
  // ---------------------------------------------------------------------------

  private isExpressCall(node: t.Node): boolean {
    // express()  |  require("express")()
    if (!t.isCallExpression(node)) return false;
    const callee = node.callee;
    if (t.isIdentifier(callee)) {
      const imp = this.module.imports.get(callee.name);
      if (imp) return imp.source === "express" && imp.imported !== "Router";
      return callee.name === "express"; // lenient for pasted snippets without the import
    }
    return isRequireOf(callee, "express");
  }

  private isRouterCall(node: t.Node): boolean {
    // express.Router()  |  Router()  |  require("express").Router()  |  new Router() is not express
    if (!t.isCallExpression(node)) return false;
    const callee = node.callee;
    if (t.isIdentifier(callee)) {
      const imp = this.module.imports.get(callee.name);
      if (imp) return imp.source === "express" && imp.imported === "Router";
      return callee.name === "Router";
    }
    if (t.isMemberExpression(callee) && propertyName(callee) === "Router") {
      const obj = callee.object;
      if (isRequireOf(obj, "express")) return true;
      if (t.isIdentifier(obj)) {
        const imp = this.module.imports.get(obj.name);
        return imp ? imp.source === "express" : obj.name === "express";
      }
    }
    return false;
  }

  /**
   * Pass 1 (fast): find `const app = express()` / `const r = express.Router()`.
   * `t.traverseFast` visits raw nodes without creating NodePaths, which is much cheaper
   * than a full Babel traversal; we don't need scopes for this step.
   */
  private collectExpressObjects(): void {
    const add = (
      name: string,
      init: t.Node,
      decl: t.VariableDeclarator | t.AssignmentExpression,
    ): void => {
      const kind = this.isExpressCall(init) ? "app" : this.isRouterCall(init) ? "router" : null;
      if (kind && !this.isApp(name))
        this.apps.push({ name, kind, declaration: decl, inferred: false });
    };
    t.traverseFast(this.ast.program, (node) => {
      if (t.isVariableDeclarator(node) && t.isIdentifier(node.id) && node.init) {
        add(node.id.name, unwrap(node.init), node);
      } else if (t.isAssignmentExpression(node) && t.isIdentifier(node.left)) {
        add(node.left.name, unwrap(node.right), node);
      }
    });
  }

  /**
   * When a file only receives the app (`module.exports = (app) => { app.get(...) }`) or is a
   * router module that got its router from elsewhere, we infer Express objects by name.
   */
  private targetOf(callee: t.MemberExpression, scope: Scope): ExpressObject | null {
    if (!t.isIdentifier(callee.object)) return null;
    const name = callee.object.name;
    const known = this.isApp(name);
    if (known) return known;
    if (!/^(app|server|api|[a-zA-Z]*[rR]outer|routes?)$/.test(name)) return null;
    // A variable created by some other call (`const app = fastify()`) is not Express.
    const binding = scope.getBinding(name);
    if (binding?.path.isVariableDeclarator() && t.isCallExpression(binding.path.node.init))
      return null;
    const inferred: ExpressObject = {
      name,
      kind: /router|routes?/i.test(name) ? "router" : "app",
      declaration: null,
      inferred: true,
    };
    this.apps.push(inferred);
    return inferred;
  }

  /**
   * Pass 2: one Babel traversal that collects routes, middleware and handlers, and records
   * every assignment inside a function for the taint step.
   *
   * Order matters and works in our favour: Babel visits `app.get("/x", (req, res) => ...)`
   * (the CallExpression) *before* the arrow function inside it, so by the time we reach a
   * function we already know whether it was registered as a route handler.
   */
  private collectAll(): void {
    const registered = new Set<t.Node>();
    const assignments: NodePath<t.VariableDeclarator | t.AssignmentExpression>[] = [];
    let functionDepth = 0;

    this.program.traverse({
      CallExpression: (p) => {
        this.calls.push(p);
        const call = this.collectCall(p);
        if (!call) return;
        for (const arg of call) {
          const fn = this.resolveFunction(arg);
          if (fn) registered.add(fn.node);
        }
      },
      Function: {
        enter: (p) => {
          functionDepth++;
          this.maybeAddHandler(p, registered.has(p.node));
        },
        exit: () => {
          functionDepth--;
        },
      },
      NewExpression: (p) => {
        this.newExpressions.push(p);
      },
      VariableDeclarator: (p) => {
        this.declarators.push(p);
        if (functionDepth > 0 && p.node.init) assignments.push(p);
      },
      AssignmentExpression: (p) => {
        this.assignments.push(p);
        if (functionDepth > 0) assignments.push(p);
      },
      "ObjectProperty|ClassProperty": (p) => {
        this.properties.push(p as NodePath<t.ObjectProperty | t.ClassProperty>);
      },
    });

    // A named handler declared *above* the route (`function login(req, res) {}` then
    // `app.post("/login", login)`) was visited before we knew it was registered.
    for (const arg of [
      ...this.routes.flatMap((r) => r.args),
      ...this.middleware.flatMap((m) => m.args),
    ]) {
      const fn = this.resolveFunction(arg);
      if (fn && !this.handlerByNode.has(fn.node)) this.maybeAddHandler(fn, true);
    }

    this.middleware.sort((a, b) => a.start - b.start);
    this.routes.sort((a, b) => a.start - b.start);
    this.handlers.sort((a, b) => (a.fn.node.start ?? 0) - (b.fn.node.start ?? 0));
    this.propagateTaint(assignments);
  }

  /** Record a route or middleware call. Returns its handler/middleware arguments, or null. */
  private collectCall(p: NodePath<t.CallExpression>): NodePath<t.Node>[] | null {
    const callee = p.node.callee;
    if (!t.isMemberExpression(callee)) return null;
    const method = propertyName(callee);
    if (!method) return null;

    // app.route("/x").get(h).post(h)
    if (ROUTE_METHODS.has(method) && t.isCallExpression(callee.object)) {
      const chain = routeChainBase(p.get("callee").get("object") as NodePath<t.Node>);
      if (!chain) return null;
      const target = this.targetOf(chain.callee, p.scope);
      if (!target) return null;
      const args = p.get("arguments") as NodePath<t.Node>[];
      this.addRoute(p, target, method, chain.pathArg, args, true);
      return args;
    }

    if (method !== "use" && !ROUTE_METHODS.has(method)) return null;
    const target = this.targetOf(callee, p.scope);
    if (!target) return null;
    const args = p.get("arguments") as NodePath<t.Node>[];

    if (method === "use") {
      const first = args[0];
      const hasPath = first !== undefined && isPathLike(first.node);
      const mwArgs = hasPath ? args.slice(1) : args;
      this.middleware.push({
        target: target.name,
        targetKind: target.kind,
        mountPath: hasPath && first && t.isStringLiteral(first.node) ? first.node.value : null,
        args: mwArgs.filter(isExpressionPath),
        call: p,
        statement: p.parentPath.isExpressionStatement() ? p.parentPath : null,
        start: p.node.start ?? 0,
      });
      return mwArgs;
    }

    // `app.get("view engine")` with one argument reads a setting; it is not a route.
    if (args.length < 2 || !args[0] || !isPathLike(args[0].node)) return null;
    this.addRoute(p, target, method, args[0], args.slice(1), false);
    return args.slice(1);
  }

  private addRoute(
    call: NodePath<t.CallExpression>,
    target: ExpressObject,
    method: string,
    pathArg: NodePath<t.Node>,
    args: NodePath<t.Node>[],
    viaRouteChain: boolean,
  ): void {
    this.routes.push({
      target: target.name,
      targetKind: target.kind,
      method,
      path: t.isStringLiteral(pathArg.node) ? pathArg.node.value : templateText(pathArg.node),
      pathNode: pathArg,
      args: args.filter(isExpressionPath),
      call,
      viaRouteChain,
      start: call.node.start ?? 0,
    });
  }

  /**
   * Decide whether a function is a request handler: either it was registered on a route or
   * middleware, or its parameters are named like one (`(req, res)` controllers in other
   * files, `(err, req, res, next)` error handlers). Then seed the taint from its `req`.
   */
  private maybeAddHandler(p: FunctionPath, isRegistered: boolean): void {
    const names = p.node.params.map((param) => paramName(param));
    const looksLikeError = names.length === 4 && /^(err|error|e|_err|_error)$/.test(names[0] ?? "");
    const looksLikeHandler =
      /^(_?req|_?request)$/.test(names[0] ?? "") && /^(_?res|_?response)$/.test(names[1] ?? "");
    if (!isRegistered && !looksLikeError && !looksLikeHandler) return;

    // Express decides "error handler" purely by arity: 4 parameters.
    const isErrorHandler = p.node.params.length === 4 && (looksLikeError || isRegistered);
    const offset = isErrorHandler ? 1 : 0;
    const handler: Handler = {
      fn: p,
      errName: isErrorHandler ? (names[0] ?? null) : null,
      reqName: names[offset] ?? null, // null when destructured: ({ body }, res) => ...
      resName: names[offset + 1] ?? null,
      nextName: names[offset + 2] ?? null,
      isErrorHandler,
    };
    this.handlers.push(handler);
    this.handlerByNode.set(p.node, handler);

    // Taint seeds: `req` is the request object; `({ body, query: { q } }, res)` taints body and q.
    const reqParam = p.node.params[offset];
    if (t.isIdentifier(reqParam)) {
      const b = p.scope.getBinding(reqParam.name);
      if (b) this.requestBindings.add(b);
    } else if (t.isObjectPattern(reqParam)) {
      this.taintSourceFields(reqParam, p.scope);
    }
  }

  /**
   * Taint propagation over the assignments recorded in pass 2 (in source order):
   * `const x = <tainted>`, `const { a } = <tainted>`, `x = <tainted>` taint the new variables,
   * and `const { body } = req` taints `body`. We repeat until nothing changes (at most a
   * few rounds) so an assignment that appears before its source, e.g. in a loop, still counts.
   */
  private propagateTaint(
    assignments: NodePath<t.VariableDeclarator | t.AssignmentExpression>[],
  ): void {
    for (let round = 0; round < 4; round++) {
      let before = 0;
      for (const mask of this.taintedBindings.values()) before += mask;
      for (const p of assignments) {
        if (p.isVariableDeclarator()) {
          const init = p.node.init;
          if (!init) continue;
          const mask = this.taintOf(init, p.scope);
          if (mask) this.taintPattern(p.node.id, p.scope, mask);
          else if (t.isObjectPattern(p.node.id) && this.isRequestObject(unwrap(init), p.scope)) {
            this.taintSourceFields(p.node.id, p.scope);
          }
        } else if (p.isAssignmentExpression()) {
          if (p.node.operator !== "=" && p.node.operator !== "+=") continue;
          const mask = this.taintOf(p.node.right, p.scope);
          if (mask) this.taintPattern(p.node.left, p.scope, mask);
        }
      }
      let after = 0;
      for (const mask of this.taintedBindings.values()) after += mask;
      if (after === before) break;
    }
  }

  /** `{ body, query: q, params: { id } }` destructured from `req`: taint the request-source fields. */
  private taintSourceFields(pattern: t.ObjectPattern, scope: Scope): void {
    for (const prop of pattern.properties) {
      if (!t.isObjectProperty(prop)) continue;
      const mask = SOURCE_MASK[propertyKey(prop) ?? ""];
      if (mask) this.taintPattern(prop.value, scope, mask);
    }
  }

  /** Mark every variable bound by a pattern (`id`, `{ a, b: { c } }`, `[x, ...rest]`) as tainted. */
  private taintPattern(pattern: t.Node, scope: Scope, mask: number): void {
    if (t.isIdentifier(pattern)) {
      const b = scope.getBinding(pattern.name);
      if (b) this.taintedBindings.set(b, (this.taintedBindings.get(b) ?? 0) | mask);
    } else if (t.isObjectPattern(pattern)) {
      for (const prop of pattern.properties) {
        this.taintPattern(t.isRestElement(prop) ? prop.argument : prop.value, scope, mask);
      }
    } else if (t.isArrayPattern(pattern)) {
      for (const el of pattern.elements) if (el) this.taintPattern(el, scope, mask);
    } else if (t.isAssignmentPattern(pattern)) {
      this.taintPattern(pattern.left, scope, mask);
    } else if (t.isRestElement(pattern)) {
      this.taintPattern(pattern.argument, scope, mask);
    }
  }
}

// -----------------------------------------------------------------------------
// Free helpers
// -----------------------------------------------------------------------------

/**
 * Babel's scope builder throws on `const a = 1; const a = 2;`, which would lose every finding in
 * a file that is only half edited. There is no option for it, so we switch the check off while
 * the context is built. That is synchronous, so no other Babel user in the process is affected.
 */
export function allowDuplicateDeclarations<T>(build: () => T): T {
  const original = Scope.prototype.checkBlockScopedCollisions;
  Scope.prototype.checkBlockScopedCollisions = () => {};
  try {
    return build();
  } finally {
    Scope.prototype.checkBlockScopedCollisions = original;
  }
}

function getProgramPath(ast: t.File): NodePath<t.Program> {
  let program: NodePath<t.Program> | null = null;
  traverse(ast, {
    Program(p) {
      program = p;
      p.stop();
    },
  });
  if (!program) throw new Error("unreachable: every File has a Program");
  return program;
}

/** Strip wrappers that don't change the value: parentheses, `as`, `!`, `<T>x`, `satisfies`. */
export function unwrap(node: t.Node): t.Node {
  for (;;) {
    if (
      t.isTSAsExpression(node) ||
      t.isTSNonNullExpression(node) ||
      t.isTSTypeAssertion(node) ||
      t.isTSSatisfiesExpression(node) ||
      t.isParenthesizedExpression(node)
    ) {
      node = node.expression;
    } else if (t.isAwaitExpression(node)) {
      node = node.argument;
    } else {
      return node;
    }
  }
}

/** `obj.prop` or `obj["prop"]` -> "prop". */
export function propertyName(node: t.MemberExpression | t.OptionalMemberExpression): string | null {
  const p = node.property;
  if (!node.computed && t.isIdentifier(p)) return p.name;
  if (t.isStringLiteral(p)) return p.value;
  return null;
}

export function propertyKey(prop: t.ObjectProperty): string | null {
  if (t.isIdentifier(prop.key) && !prop.computed) return prop.key.name;
  if (t.isStringLiteral(prop.key)) return prop.key.value;
  return null;
}

/** `a.b.c` -> "a.b.c"; anything with calls or computed keys -> null. */
export function memberName(node: t.Node): string | null {
  if (t.isIdentifier(node)) return node.name;
  if (t.isThisExpression(node)) return "this";
  if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
    const obj = memberName(node.object);
    const prop = propertyName(node);
    return obj !== null && prop !== null ? `${obj}.${prop}` : null;
  }
  return null;
}

/** `require("x")` */
export function isRequireOf(node: t.Node, source?: string): boolean {
  return (
    t.isCallExpression(node) &&
    t.isIdentifier(node.callee, { name: "require" }) &&
    t.isStringLiteral(node.arguments[0]) &&
    (source === undefined || node.arguments[0].value === source)
  );
}

function isPathLike(node: t.Node): boolean {
  return (
    t.isStringLiteral(node) ||
    t.isTemplateLiteral(node) ||
    t.isRegExpLiteral(node) ||
    (t.isArrayExpression(node) && node.elements.every((e) => e && isPathLike(e)))
  );
}

function templateText(node: t.Node): string | null {
  if (t.isTemplateLiteral(node) && node.expressions.length === 0) {
    return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("");
  }
  return null;
}

function isExpressionPath(p: NodePath<t.Node>): p is NodePath<t.Expression> {
  return t.isExpression(p.node);
}

function paramName(param: t.Node): string | null {
  if (t.isIdentifier(param)) return param.name;
  if (t.isAssignmentPattern(param)) return paramName(param.left);
  if (t.isTSParameterProperty(param)) return paramName(param.parameter);
  return null;
}

/** For `x.route("/p").get(a).post(b)` return the `x.route` callee and the "/p" argument. */
function routeChainBase(
  start: NodePath<t.Node>,
): { callee: t.MemberExpression; pathArg: NodePath<t.Node> } | null {
  let current = start;
  // Walk down `.post(b)` -> `.get(a)` -> `.route("/p")`.
  while (current.isCallExpression() && t.isMemberExpression(current.node.callee)) {
    const callee = current.node.callee;
    const name = propertyName(callee);
    if (name === "route") {
      const arg = current.get("arguments")[0];
      return arg ? { callee, pathArg: arg } : null;
    }
    if (!name || !ROUTE_METHODS.has(name)) return null;
    current = current.get("callee").get("object") as NodePath<t.Node>;
  }
  return null;
}

function collectModuleInfo(program: NodePath<t.Program>, filename?: string): ModuleInfo {
  const imports = new Map<string, ModuleImport>();
  let hasEsm = false;
  let hasCjs = false;
  let insertLine = 0;
  const body = program.node.body;

  // Skip a leading "use strict" / shebang: imports go after them.
  for (const d of program.node.directives) insertLine = Math.max(insertLine, d.loc?.end.line ?? 0);

  for (const stmt of body) {
    if (t.isImportDeclaration(stmt)) {
      hasEsm = true;
      insertLine = stmt.loc?.end.line ?? insertLine;
      for (const s of stmt.specifiers) {
        const imported = t.isImportDefaultSpecifier(s)
          ? "default"
          : t.isImportNamespaceSpecifier(s)
            ? "*"
            : t.isIdentifier(s.imported)
              ? s.imported.name
              : s.imported.value;
        imports.set(s.local.name, { source: stmt.source.value, imported });
      }
      continue;
    }
    if (t.isExportDeclaration(stmt)) hasEsm = true;
    if (t.isVariableDeclaration(stmt)) {
      let isRequireStmt = false;
      for (const d of stmt.declarations) {
        const init = d.init ? unwrap(d.init) : null;
        if (!init) continue;
        // const x = require("m")      const x = require("m").y
        let source: string | null = null;
        let member: string | null = null;
        if (isRequireOf(init))
          source = ((init as t.CallExpression).arguments[0] as t.StringLiteral).value;
        else if (t.isMemberExpression(init) && isRequireOf(init.object)) {
          source = ((init.object as t.CallExpression).arguments[0] as t.StringLiteral).value;
          member = propertyName(init);
        }
        if (source === null) continue;
        isRequireStmt = true;
        hasCjs = true;
        if (t.isIdentifier(d.id)) imports.set(d.id.name, { source, imported: member ?? "*" });
        else if (t.isObjectPattern(d.id)) {
          for (const prop of d.id.properties) {
            if (t.isObjectProperty(prop) && t.isIdentifier(prop.value)) {
              imports.set(prop.value.name, { source, imported: propertyKey(prop) ?? "*" });
            }
          }
        }
      }
      if (isRequireStmt) insertLine = stmt.loc?.end.line ?? insertLine;
    }
  }

  if (!hasEsm && !hasCjs) {
    program.traverse({
      CallExpression(p) {
        if (isRequireOf(p.node)) {
          hasCjs = true;
          p.stop();
        }
      },
    });
  }
  const esmByDefault =
    program.node.sourceType === "module" || /\.(mjs|ts|tsx|mts)$/i.test(filename ?? "");
  const style = hasEsm ? "esm" : hasCjs ? "cjs" : esmByDefault ? "esm" : "cjs";
  // Babel lines are 1-based and `insertLine` is the last line of the last import,
  // so as a 0-based line number it already points to the line *after* the imports.
  return { style, imports, importInsertLine: insertLine };
}
