import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { Route, ScanContext } from "../context.js";
import { insertAt, WEBSEC } from "../fixes/edits.js";
import type { Fix, Rule, RuleReport, Severity, TextEdit } from "../types.js";
import {
  isRateLimiter,
  isWebsecStack,
  middlewareBefore,
  mountCovers,
  mountsOf,
} from "./helpers.js";
import { websecSetupFix } from "./sl001-security-headers.js";

/** Login-style routes: only state-changing methods matter (GET /login usually just renders a form). */
const LOGIN_WORDS = ["login", "log-in", "signin", "sign-in", "register", "signup", "sign-up"];
/** Token/code-checking routes: brute-forceable with any method (GET /verify/:token). */
const TOKEN_WORDS = ["reset", "otp", "verify", "forgot", "2fa", "mfa"];
const SAFE_METHODS = new Set(["get", "head", "options"]);

/** True if a path segment is (or starts/ends with) the word: /auth/login, /reset-password, /verify-otp. */
function hasWord(path: string, word: string): boolean {
  return path
    .toLowerCase()
    .split("/")
    .some((seg) => new RegExp(`(^|[-_])${word.replace(/-/g, "[-_]?")}([-_]|$)`).test(seg));
}

export function isAuthRoute(route: Route, extra: string[] = []): boolean {
  if (route.path === null) return false;
  const p = route.path;
  if (TOKEN_WORDS.some((w) => hasWord(p, w))) return true;
  if (extra.some((e) => p === e || hasWord(p, e.replace(/^\//, "")))) return true;
  return !SAFE_METHODS.has(route.method) && LOGIN_WORDS.some((w) => hasWord(p, w));
}

function limits(ctx: ScanContext, args: NodePath<t.Node>[]): boolean {
  // websec() includes a global rate limiter, so it counts as "a rate limiter".
  return args.some((a) => {
    const info = ctx.describe(a);
    return isRateLimiter(info) || isWebsecStack(info);
  });
}

/**
 * Is any limiter in front of this route? Checks, in order:
 *  - the route's own middleware arguments: app.post("/login", limiter, handler)
 *  - app/router-level middleware registered earlier: app.use(limiter)
 *  - for a router, where it is mounted in this file: app.use("/auth", limiter, authRouter)
 * Returns "unknown" when the router is mounted in another file (we can't see that file).
 */
function isLimited(ctx: ScanContext, route: Route): boolean | "unknown" {
  if (limits(ctx, route.args.slice(0, -1))) return true;
  if (middlewareBefore(ctx, route).some((m) => limits(ctx, m.args))) return true;

  const target = ctx.isApp(route.target);
  if (target?.kind === "app" && !target.inferred) return false;
  const mounts = mountsOf(ctx, route.target);
  if (mounts.length === 0) return "unknown";
  return mounts.every(
    ({ use, before }) =>
      limits(ctx, before) ||
      ctx.middleware.some(
        (m) =>
          m.target === use.target &&
          m.start < use.start &&
          mountCovers(m.mountPath, use.mountPath) &&
          limits(ctx, m.args),
      ),
  );
}

/** Find a websec stack variable visible from the route: `const security = websec()`. */
function securityVarFor(ctx: ScanContext, route: Route): string | null {
  for (const d of ctx.declarators) {
    if (!t.isIdentifier(d.node.id) || !d.node.init) continue;
    if (!isWebsecStack(ctx.describe(d.get("init") as NodePath<t.Node>))) continue;
    const name = d.node.id.name;
    const visible = route.call.scope.getBinding(name)?.identifier === d.node.id;
    if (visible && (d.node.start ?? 0) < route.start) return name;
  }
  return null;
}

/** Insert `<limiter>, ` just before the route's first handler argument. */
function limiterEdit(ctx: ScanContext, route: Route, limiterCall: string): TextEdit | null {
  const first = route.args[0];
  if (!first) return null;
  return insertAt(ctx.toRange(first.node).start, `${limiterCall}, `);
}

function buildFix(ctx: ScanContext, route: Route): Fix | null {
  // 1. A websec stack already exists: use its authLimiter().
  const existing = securityVarFor(ctx, route);
  if (existing) {
    const edit = limiterEdit(ctx, route, `${existing}.authLimiter()`);
    return edit
      ? { title: `Add ${existing}.authLimiter() to this route`, edits: [edit], needsImport: WEBSEC }
      : null;
  }
  // 2. The app is created in this file: add websec-kit to it, then its authLimiter().
  const target = ctx.isApp(route.target);
  if (target?.kind === "app" && !target.inferred) {
    const setup = websecSetupFix(ctx, target);
    const edit = limiterEdit(ctx, route, `${setup?.securityName ?? "security"}.authLimiter()`);
    if (!setup || !edit) return null;
    return {
      title: "Add websec-kit and its auth rate limiter to this route",
      edits: [...setup.fix.edits, edit],
      needsImport: WEBSEC,
    };
  }
  // 3. A router file with no websec instance in sight: `websec.authLimiter()` would throw if this
  //    file loads before websec() runs, so we don't guess; the suggestion explains what to do.
  return null;
}

export const sl002: Rule = {
  id: "SL002",
  name: "auth-route-without-rate-limit",
  severity: "error",
  description: "Login, signup, password reset and OTP routes must be rate limited.",
  explanation: `### Authentication route without a rate limiter

**What is wrong:** a login / signup / password-reset / OTP / verification route accepts unlimited
requests.

**Why it is dangerous:** attackers can try thousands of passwords per minute (credential stuffing
and brute force), guess 6-digit OTP or reset codes (only 1,000,000 possibilities), and flood
signup to create spam accounts or burn your email/SMS budget.

**Example attack:** \`for code in 000000..999999: POST /verify-otp {code}\` takes minutes without
a limit; with 5 attempts per 15 minutes it takes years.

**Fix:** put a strict limiter in front of the route:

\`\`\`js
const security = websec();
app.use(security);
app.post("/login", security.authLimiter(), loginHandler); // 5 attempts / 15 min per IP
\`\`\`

\`authLimiter()\` shares one counter across every route that uses it, so 5 attempts means 5
across login, signup and reset. Any \`express-rate-limit\` limiter also silences this rule.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    const extra = ctx.options.extraAuthRoutes ?? [];
    for (const route of ctx.routes) {
      if (!isAuthRoute(route, extra)) continue;
      const limited = isLimited(ctx, route);
      if (limited === true) continue;
      // A router mounted in another file may get its limiter there: say so, and shout less.
      const severity: Severity | undefined = limited === "unknown" ? "warning" : undefined;
      const fix = buildFix(ctx, route);
      reports.push({
        node: route.pathNode?.node ?? route.call.node,
        message:
          limited === "unknown"
            ? `Auth route ${route.method.toUpperCase()} ${route.path} has no rate limiter here (check where "${route.target}" is mounted).`
            : `Auth route ${route.method.toUpperCase()} ${route.path} has no rate limiter: passwords and codes can be brute-forced.`,
        ...(severity ? { severity } : {}),
        ...(fix ? { fix } : {}),
        suggestion: `// Where you create the app:\nconst security = websec();\napp.use(security);\nmodule.exports.security = security;\n\n// In this file:\n${route.target}.${route.method}("${route.path}", security.authLimiter(), handler);`,
      });
    }
    return reports;
  },
};
