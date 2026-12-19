/**
 * Helpers for rules that look at library calls and their option objects:
 * "is this child_process.exec?", "does the options object contain `limit`?".
 */
import type { NodePath, Scope } from "@babel/traverse";
import * as t from "@babel/types";
import { propertyKey, unwrap, type ScanContext } from "../context.js";

/** Which library function a call refers to, e.g. { module: "child_process", fn: "exec" }. */
export interface ApiCall {
  /** Module without the "node:" prefix; null when the file has no import for it. */
  module: string | null;
  fn: string;
  /** Callee as written: "cp.exec". */
  name: string;
}

/** Seven rules ask about every call in the file, so remember the answer per callee node. */
const resolved = new WeakMap<t.Node, ApiCall | null>();

/** The library function a call (or `new X()`) refers to. */
export function apiOf(
  ctx: ScanContext,
  call: NodePath<t.CallExpression> | NodePath<t.NewExpression>,
): ApiCall | null {
  const key = call.node.callee;
  let api = resolved.get(key);
  if (api === undefined) {
    api = resolveApi(ctx, call.get("callee") as NodePath<t.Node>);
    resolved.set(key, api);
  }
  return api;
}

/**
 * Resolve a callee through imports, renames (`const { exec: run } = require(...)`) and
 * `promisify(exec)` wrappers.
 */
function resolveApi(ctx: ScanContext, callee: NodePath<t.Node>, depth = 0): ApiCall | null {
  if (depth < 3 && callee.isIdentifier()) {
    const decl = callee.scope.getBinding(callee.node.name)?.path;
    const init = decl?.isVariableDeclarator() ? (decl.get("init") as NodePath<t.Node>) : null;
    if (init?.isCallExpression()) {
      const wrapper = ctx.describe(init.get("callee") as NodePath<t.Node>);
      const inner = init.get("arguments")[0];
      if (wrapper && /(^|\.)promisify$/.test(wrapper.name) && inner)
        return resolveApi(ctx, inner as NodePath<t.Node>, depth + 1);
    }
  }
  const info = ctx.describe(callee);
  if (!info) return null;
  const renamed = info.imported && info.imported !== "*" && info.imported !== "default";
  const last = info.name.split(".").pop() ?? info.name;
  return {
    module: info.module?.replace(/^node:/, "") ?? null,
    fn: !info.name.includes(".") && renamed ? (info.imported ?? last) : last,
    name: info.name,
  };
}

/** An object literal, directly or through `const options = { ... }`. */
export function resolveObject(
  node: t.Node | null | undefined,
  scope: Scope,
): t.ObjectExpression | null {
  if (!node) return null;
  const n = unwrap(node);
  if (t.isObjectExpression(n)) return n;
  if (!t.isIdentifier(n)) return null;
  const binding = scope.getBinding(n.name);
  const init = binding?.path.isVariableDeclarator() ? binding.path.node.init : null;
  const value = init ? unwrap(init) : null;
  return binding?.constant && t.isObjectExpression(value) ? value : null;
}

export function getProp(obj: t.ObjectExpression, name: string): t.ObjectProperty | undefined {
  return obj.properties.find(
    (p): p is t.ObjectProperty => t.isObjectProperty(p) && propertyKey(p) === name,
  );
}

/** `{ ...defaults }`: we can't see every option, so rules looking for a missing one stay quiet. */
export function hasSpread(obj: t.ObjectExpression): boolean {
  return obj.properties.some((p) => t.isSpreadElement(p));
}

/** The variable a call chain starts from: `res.status(500).json(...)` -> `res`. */
export function chainRoot(node: t.Node): string | null {
  while (t.isMemberExpression(node) || t.isCallExpression(node))
    node = t.isMemberExpression(node) ? node.object : node.callee;
  return t.isIdentifier(node) ? node.name : null;
}

/** Source text of the request handler around a path ("" outside handlers). */
export function handlerText(ctx: ScanContext, path: NodePath<t.Node>): string {
  const h = ctx.enclosingHandler(path);
  return h ? ctx.text(h.fn.node) : "";
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
