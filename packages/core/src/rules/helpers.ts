/**
 * Detection helpers shared by several rules: "is this middleware helmet / websec-kit /
 * a rate limiter?", "which middleware runs before this route?".
 */
import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { CalleeInfo, MiddlewareUse, Route, ScanContext } from "../context.js";

/** `websec()` from websec-kit: `websec`, a default import, or `wk.websec` on a namespace import. */
export function isWebsecStack(info: CalleeInfo | null): boolean {
  if (!info) return false;
  if (info.module === "websec-kit") {
    if (!info.name.includes(".")) return info.imported === "websec" || info.imported === "default";
    return /\.(websec|default)$/.test(info.name) && info.name.split(".").length === 2;
  }
  // Lenient for pasted snippets with no import line.
  return info.module === null && info.name === "websec";
}

/** helmet() or any helmet sub-middleware (`helmet.frameguard()`). */
export function isHelmet(info: CalleeInfo | null): boolean {
  if (!info) return false;
  if (info.module === "helmet") return true;
  return info.module === null && /^helmet(\.|$)/.test(info.name);
}

const LIMITER_MODULES = new Set([
  "express-rate-limit",
  "rate-limiter-flexible",
  "express-slow-down",
  "express-brute",
]);

/** express-rate-limit & co, websec's authLimiter, or anything named like a limiter. */
export function isRateLimiter(info: CalleeInfo | null): boolean {
  if (!info) return false;
  if (info.module && LIMITER_MODULES.has(info.module)) return true;
  return /rate.?limit|limiter|throttl|slow.?down|brute/i.test(info.name);
}

const CSRF_MODULES = new Set(["csurf", "csrf-csrf", "lusca", "tiny-csrf"]);

export function isCsrf(info: CalleeInfo | null): boolean {
  return !!info?.module && CSRF_MODULES.has(info.module);
}

export function describeAll(ctx: ScanContext, args: NodePath<t.Node>[]): (CalleeInfo | null)[] {
  return args.map((a) => ctx.describe(a));
}

/** Does a `use()` mount path cover a route path? `null` mount = everything. */
export function mountCovers(mountPath: string | null, routePath: string | null): boolean {
  if (mountPath === null || mountPath === "/") return true;
  if (routePath === null) return false;
  const m = mountPath.replace(/\/+$/, "");
  return routePath === m || routePath.startsWith(m + "/");
}

/**
 * Middleware that runs before a route on the same app/router: `use()` calls on that target,
 * earlier in the file, whose mount path covers the route.
 */
export function middlewareBefore(ctx: ScanContext, route: Route): MiddlewareUse[] {
  return ctx.middleware.filter(
    (m) =>
      m.target === route.target && m.start < route.start && mountCovers(m.mountPath, route.path),
  );
}

/**
 * Where a router is mounted in this file: `app.use("/auth", limiter, authRouter)`.
 * Returns the mount call and the arguments that come before the router in it.
 */
export function mountsOf(
  ctx: ScanContext,
  routerName: string,
): { use: MiddlewareUse; before: NodePath<t.Expression>[] }[] {
  const out: { use: MiddlewareUse; before: NodePath<t.Expression>[] }[] = [];
  for (const use of ctx.middleware) {
    const idx = use.args.findIndex((a) => t.isIdentifier(a.node, { name: routerName }));
    if (idx >= 0) out.push({ use, before: use.args.slice(0, idx) });
  }
  return out;
}

/** Top-level-ish statement that contains a node, e.g. to insert code after it. */
export function statementOf(path: NodePath<t.Node>): NodePath<t.Statement> | null {
  return path.isStatement() ? path : path.getStatementParent();
}

/** Split an identifier into lower-case words: `jwtSecret`, `JWT_SECRET`, `api-key` -> [jwt, secret]. */
export function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}
