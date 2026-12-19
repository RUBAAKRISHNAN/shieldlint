import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { Route, ScanContext } from "../context.js";
import { BEHAVIOUR_CHANGE, insertAt, websecCallee, WEBSEC } from "../fixes/edits.js";
import type { Fix, Rule, RuleReport, Severity, TextEdit } from "../types.js";
import {
  isRateLimiter,
  isWebsecStack,
  middlewareBefore,
  mountCovers,
  mountsOf,
} from "./helpers.js";
import { escapeRegExp } from "./api.js";
import { websecSetupFix } from "./sl001-security-headers.js";

/** Login-style routes: only state-changing methods matter (GET /login usually just renders a form). */
const LOGIN_WORDS = ["login", "log-in", "signin", "sign-in", "register", "signup", "sign-up"];
/** Token/code-checking routes: brute-forceable with any method (GET /verify/:token). */
const TOKEN_WORDS = ["reset", "otp", "verify", "forgot", "2fa", "mfa"];
const SAFE_METHODS = new Set(["get", "head", "options"]);

/** One pattern per word, built once: this runs for every word on every route. */
const wordPatterns = new Map<string, RegExp>();

function wordPattern(word: string): RegExp {
  let re = wordPatterns.get(word);
  if (!re) {
    // Words can come from user settings, so escape them. "log-in" also matches log_in and login.
    const body = word.toLowerCase().split("-").map(escapeRegExp).join("[-_]?");
    re = new RegExp(`(^|[/_-])${body}([/_-]|$)`);
    wordPatterns.set(word, re);
  }
  return re;
}

/** True if a path segment is (or starts/ends with) the word: /auth/login, /reset-password, /verify-otp. */
function hasWord(path: string, word: string): boolean {
  return wordPattern(word).test(path.toLowerCase());
}

export function isAuthRoute(route: Route, extra: string[] = []): boolean {
  if (route.path === null) return false;
  const p = route.path;
  if (TOKEN_WORDS.some((w) => hasWord(p, w))) return true;
  const names = extra.map((e) => e.trim().replace(/^\/+|\/+$/g, "")).filter((e) => e !== "");
  if (names.some((e) => hasWord(p, e))) return true;
  return !SAFE_METHODS.has(route.method) && LOGIN_WORDS.some((w) => hasWord(p, w));
}

/**
 * How well a set of middleware limits requests:
 *   "dedicated" - a real limiter: express-rate-limit, security.authLimiter(), ...
 *   "global"    - only the websec() stack, whose global limit is 100 requests / 15 min per IP
 *   "none"
 */
type Coverage = "dedicated" | "global" | "none";

function coverageOf(ctx: ScanContext, args: NodePath<t.Node>[]): Coverage {
  let best: Coverage = "none";
  for (const a of args) {
    const info = ctx.describe(a);
    if (isRateLimiter(info)) return "dedicated";
    if (isWebsecStack(info)) best = "global";
  }
  return best;
}

function strongest(levels: Coverage[]): Coverage {
  return levels.includes("dedicated") ? "dedicated" : levels.includes("global") ? "global" : "none";
}

function weakest(levels: Coverage[]): Coverage {
  return levels.includes("none") ? "none" : levels.includes("global") ? "global" : "dedicated";
}

/**
 * What limits this route? Looks at, in order:
 *  - the route's own middleware arguments: app.post("/login", limiter, handler)
 *  - app/router-level middleware registered earlier: app.use(limiter)
 *  - for a router, where it is mounted in this file: app.use("/auth", limiter, authRouter)
 * Returns "unknown" when the router is mounted in another file (we can't see that file).
 */
function coverage(ctx: ScanContext, route: Route): Coverage | "unknown" {
  const own = strongest([
    coverageOf(ctx, route.args.slice(0, -1)),
    ...middlewareBefore(ctx, route).map((m) => coverageOf(ctx, m.args)),
  ]);
  if (own === "dedicated") return own;

  const target = ctx.isApp(route.target);
  if (target?.kind === "app" && !target.inferred) return own;
  const mounts = mountsOf(ctx, route.target);
  if (mounts.length === 0) return own === "global" ? own : "unknown";
  // Every place the router is mounted must be covered; take the weakest mount.
  const viaMounts = weakest(
    mounts.map(({ use, before }) =>
      strongest([
        coverageOf(ctx, before),
        ...ctx.middleware
          .filter(
            (m) =>
              m.target === use.target &&
              m.start < use.start &&
              mountCovers(m.mountPath, use.mountPath),
          )
          .map((m) => coverageOf(ctx, m.args)),
      ]),
    ),
  );
  return strongest([own, viaMounts]);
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

function buildFix(ctx: ScanContext, route: Route, cov: Coverage | "unknown"): Fix | null {
  // 1. A websec stack variable exists: use its authLimiter(). Safe and focused.
  const existing = securityVarFor(ctx, route);
  if (existing) {
    const edit = limiterEdit(ctx, route, `${existing}.authLimiter()`);
    return edit
      ? { title: `Add ${existing}.authLimiter() to this route`, edits: [edit], needsImport: WEBSEC }
      : null;
  }
  // 2. Covered by an inline `app.use(websec())` that already ran (it is registered before the
  //    route), so the static helper is safe: websec.authLimiter() uses the latest websec() call.
  if (cov === "global") {
    const websec = websecCallee(ctx);
    if (!websec || websec.edits.length > 0) return null;
    const edit = limiterEdit(ctx, route, `${websec.callee}.authLimiter()`);
    return edit
      ? {
          title: `Add ${websec.callee}.authLimiter() to this route`,
          edits: [edit],
          needsImport: WEBSEC,
        }
      : null;
  }
  // 3. The app is created in this file: add websec-kit to it, then its authLimiter().
  //    This turns on the whole websec stack, so it is not preferred and not part of "Fix all".
  const target = ctx.isApp(route.target);
  if (target?.kind === "app" && !target.inferred) {
    const setup = websecSetupFix(ctx, target);
    const edit = limiterEdit(ctx, route, `${setup?.securityName ?? "security"}.authLimiter()`);
    if (!setup || !edit) return null;
    return {
      title: "Add websec-kit and its auth rate limiter to this route",
      edits: [...setup.fix.edits, edit],
      needsImport: WEBSEC,
      ...BEHAVIOUR_CHANGE,
    };
  }
  // 4. A router file with no websec instance in sight: `websec.authLimiter()` would throw if this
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
across login, signup and reset. Any \`express-rate-limit\` limiter also silences this rule.

A route covered only by \`app.use(security)\` is reported as **info**: websec's global limit
(100 requests per 15 minutes per IP) still allows hundreds of password guesses an hour.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    const extra = ctx.options.extraAuthRoutes ?? [];
    for (const route of ctx.routes) {
      if (!isAuthRoute(route, extra)) continue;
      const cov = coverage(ctx, route);
      if (cov === "dedicated") continue;
      const label = `${route.method.toUpperCase()} ${route.path}`;
      // A router mounted in another file may get its limiter there: say so, and shout less.
      // Only websec's global limit (100 / 15 min) is a real limit, but a weak one for logins: info.
      const severity: Severity | undefined =
        cov === "unknown" ? "warning" : cov === "global" ? "info" : undefined;
      const fix = buildFix(ctx, route, cov);
      reports.push({
        node: route.pathNode?.node ?? route.call.node,
        message:
          cov === "unknown"
            ? `Auth route ${label} has no rate limiter here (check where "${route.target}" is mounted).`
            : cov === "global"
              ? `Auth route ${label} is only covered by websec-kit's global limit (100 requests / 15 min): add authLimiter() (5 attempts / 15 min).`
              : `Auth route ${label} has no rate limiter: passwords and codes can be brute-forced.`,
        ...(severity ? { severity } : {}),
        ...(fix ? { fix } : {}),
        suggestion: `// Where you create the app:\nconst security = websec();\napp.use(security);\nmodule.exports.security = security;\n\n// In this file:\n${route.target}.${route.method}("${route.path}", security.authLimiter(), handler);`,
      });
    }
    return reports;
  },
};
