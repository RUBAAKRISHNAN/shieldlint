import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { MiddlewareUse, Route, ScanContext } from "../context.js";
import { deleteLines, insertLinesBefore, ownsItsLines } from "../fixes/edits.js";
import type { Fix, Rule, RuleReport } from "../types.js";
import { isCsrf, isHelmet, isRateLimiter, isWebsecStack, mountCovers } from "./helpers.js";

/** Health checks are often registered first on purpose, to skip rate limiting. */
const HEALTH_PATH =
  /^\/(health|healthz|healthcheck|ready|readyz|live|livez|status|ping|metrics)(\/|$)/i;

function securityKind(ctx: ScanContext, use: MiddlewareUse): string | null {
  for (const arg of use.args) {
    const info = ctx.describe(arg);
    if (isWebsecStack(info)) return "websec-kit";
    if (isHelmet(info)) return "helmet";
    if (isRateLimiter(info)) return "rate limiter";
    if (isCsrf(info)) return "CSRF protection";
  }
  return null;
}

/** Something that handles requests: a route, or a router / sub-app mounted with `use()`. */
interface Endpoint {
  start: number;
  path: string | null;
  call: NodePath<t.CallExpression>;
  label: string;
}

function endpointsOf(ctx: ScanContext, target: string): Endpoint[] {
  const routes: Endpoint[] = ctx.routes
    .filter((r: Route) => r.target === target)
    .map((r) => ({
      start: r.start,
      path: r.path,
      call: r.call,
      label: `${r.method.toUpperCase()} ${r.path ?? "(dynamic path)"}`,
    }));
  // app.use("/api", apiRouter): a mounted router or a router module required from a local file.
  const mounted: Endpoint[] = ctx.middleware
    .filter((m) => m.target === target && m.mountPath !== null)
    .filter((m) =>
      m.args.some((a) => {
        const info = ctx.describe(a);
        const isRouter = t.isIdentifier(a.node) && ctx.isApp(a.node.name)?.kind === "router";
        return (
          isRouter || info?.name === "express.Router" || (info?.module?.startsWith(".") ?? false)
        );
      }),
    )
    .map((m) => ({
      start: m.start,
      path: m.mountPath,
      call: m.call,
      label: `routes mounted at ${m.mountPath}`,
    }));
  return [...routes, ...mounted].sort((a, b) => a.start - b.start);
}

/**
 * Fix: move the middleware statement to just above the first endpoint. Only offered when it is
 * safe: both statements sit in the same block, the middleware is alone on its lines, and every
 * variable it uses is already declared above the new position (no "used before defined").
 */
function moveFix(ctx: ScanContext, use: MiddlewareUse, first: Endpoint): Fix | null {
  const stmt = use.statement;
  const firstStmt = first.call.getStatementParent();
  if (!stmt || !firstStmt || stmt.parentPath !== firstStmt.parentPath) return null;
  if (!ownsItsLines(ctx, stmt.node) || !ownsItsLines(ctx, firstStmt.node)) return null;

  const target = firstStmt.node.start ?? 0;
  let safe = true;
  stmt.traverse({
    Identifier(p) {
      if (!p.isReferencedIdentifier()) return;
      const b = p.scope.getBinding(p.node.name);
      if (!b || b.kind === "module" || b.kind === "hoisted") return;
      if ((b.identifier.start ?? 0) > target) safe = false;
    },
  });
  if (!safe) return null;

  const indent = ctx.indentOf(firstStmt.node);
  const text = ctx.text(stmt.node);
  return {
    title: "Move this middleware above the first route",
    edits: [insertLinesBefore(ctx, firstStmt.node, [indent + text]), deleteLines(ctx, stmt.node)],
  };
}

export const sl010: Rule = {
  id: "SL010",
  name: "middleware-after-routes",
  severity: "warning",
  description: "Security middleware must be registered before the routes it should protect.",
  explanation: `### Security middleware registered after routes

**What is wrong:** Express runs middleware and routes **in the order they are registered**. A route
added before \`app.use(helmet())\` / \`app.use(security)\` / \`app.use(limiter)\` answers the request
itself, so the middleware never runs for it.

**Why it is dangerous:** the routes you registered first silently get no security headers, no rate
limit and no CSRF check, even though the code "has" them. This is easy to miss in review because
the middleware is right there in the file.

**Example attack:** \`app.post("/api/transfer", ...)\` is registered above \`app.use(csrfProtection)\`,
so a malicious site can make a logged-in user's browser submit a transfer.

**Fix:** register security middleware first, then routes:

\`\`\`js
const app = express();
app.use(security);           // 1. security middleware
app.use(express.json());     // 2. parsers
app.get("/api/items", list); // 3. routes
\`\`\`

Health-check routes (\`/health\`, \`/ping\`...) above a rate limiter are ignored by this rule,
because that is usually deliberate.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    const targets = new Set(ctx.middleware.map((m) => m.target));
    for (const target of targets) {
      const endpoints = endpointsOf(ctx, target);
      for (const use of ctx.middleware.filter((m) => m.target === target)) {
        const kind = securityKind(ctx, use);
        if (!kind) continue;
        const early = endpoints.filter(
          (e) =>
            e.start < use.start &&
            !(e.path && HEALTH_PATH.test(e.path)) &&
            (use.mountPath === null || mountCovers(use.mountPath, e.path)),
        );
        const first = early[0];
        if (!first) continue;
        const fix = moveFix(ctx, use, first);
        reports.push({
          node: use.call.node,
          message: `${kind} is registered after ${early.length} route${early.length > 1 ? "s" : ""} (first: ${first.label}), so it does not protect ${early.length > 1 ? "them" : "it"}.`,
          ...(fix ? { fix } : {}),
        });
      }
    }
    return reports;
  },
};
