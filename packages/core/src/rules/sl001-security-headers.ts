import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { ExpressObject, ScanContext } from "../context.js";
import {
  BEHAVIOUR_CHANGE,
  declarationStatement,
  freeName,
  insertLinesAfter,
  websecCallee,
  websecSetupLines,
  WEBSEC,
} from "../fixes/edits.js";
import type { Fix, Rule, RuleReport } from "../types.js";
import { isHelmet, isWebsecStack } from "./helpers.js";

/** True if the app gets helmet or websec-kit: `app.use(helmet())`, `app.use(security)`, `websec.protect(app, ...)`. */
export function hasSecurityHeaders(ctx: ScanContext, app: string): boolean {
  const used = ctx.middleware
    .filter((m) => m.target === app)
    .some((m) =>
      m.args.some((a) => {
        const info = ctx.describe(a);
        return isHelmet(info) || isWebsecStack(info);
      }),
    );
  if (used) return true;
  // websec.protect(app, routes) sets everything up itself.
  return ctx.calls.some((c) => {
    if (!t.isIdentifier(c.node.arguments[0], { name: app })) return false; // cheap check first
    const callee = c.get("callee");
    if (!callee.isMemberExpression()) return false;
    const info = ctx.describe(callee.get("object"));
    return isWebsecStack(info) && t.isIdentifier(callee.node.property, { name: "protect" });
  });
}

/**
 * Fix: add the websec-kit stack right after `const app = express();`. If the file already
 * creates a websec stack (`const security = websec()`) we only add `app.use(security)`.
 */
export function websecSetupFix(
  ctx: ScanContext,
  app: ExpressObject,
): { fix: Fix; securityName: string } | null {
  if (!app.declaration) return null;
  const stmt = declarationStatement(ctx, app.declaration);
  if (!stmt) return null;
  const indent = ctx.indentOf(stmt.node);

  const existing = ctx.declarators.find(
    (d) =>
      t.isIdentifier(d.node.id) &&
      d.node.init &&
      isWebsecStack(ctx.describe(d.get("init") as NodePath<t.Node>)),
  );
  if (existing && t.isIdentifier(existing.node.id)) {
    const name = existing.node.id.name;
    const after =
      (existing.node.start ?? 0) > (stmt.node.start ?? 0) ? existing.getStatementParent() : stmt;
    if (!after) return null;
    return {
      securityName: name,
      fix: {
        title: `Use the websec-kit stack on ${app.name}`,
        edits: [insertLinesAfter(ctx, after.node, [`${indent}${app.name}.use(${name});`])],
        needsImport: WEBSEC,
        ...BEHAVIOUR_CHANGE,
      },
    };
  }

  const websec = websecCallee(ctx);
  if (!websec) return null;
  const securityName = freeName(ctx, "security");
  return {
    securityName,
    fix: {
      title: "Add websec-kit security middleware (headers, CORS, rate limits, CSRF)",
      edits: [
        ...websec.edits,
        insertLinesAfter(
          ctx,
          stmt.node,
          websecSetupLines(indent, websec.callee, securityName, app.name),
        ),
      ],
      needsImport: WEBSEC,
      // Turning on websec changes behaviour (CSRF, CORS allow-list, global rate limit,
      // required secrets), so it is never the default choice and never part of "Fix all".
      ...BEHAVIOUR_CHANGE,
    },
  };
}

export const sl001: Rule = {
  id: "SL001",
  name: "missing-security-headers",
  severity: "warning",
  description: "The Express app has no security headers middleware (helmet or websec-kit).",
  explanation: `### No security headers middleware

**What is wrong:** this Express app never mounts \`helmet()\` or \`websec-kit\`, so responses go out
without the HTTP headers browsers use to protect users.

**Why it is dangerous:** without \`Content-Security-Policy\` an XSS bug can load any script; without
\`X-Frame-Options\` / \`frame-ancestors\` your pages can be framed for clickjacking; without
\`Strict-Transport-Security\` users can be downgraded to plain HTTP; and \`X-Powered-By: Express\`
tells attackers which exploits to try.

**Example attack:** an attacker's page loads your "Delete account" page in an invisible iframe and
tricks the user into clicking the hidden button (clickjacking).

**Fix:** mount a headers middleware before your routes:

\`\`\`js
const { websec } = require("websec-kit");
const app = express();
const security = websec({
  cors: { origins: process.env.CORS_ORIGINS?.split(",") ?? [] },
});
app.use(security);
\`\`\`

The Quick Fix inserts this starter config with TODO comments. Review it before shipping,
because websec-kit changes how the app behaves:

- **CSRF protection is on:** browser clients must send a token (from \`security.csrfRoute()\`)
  in the \`x-csrf-token\` header on POST/PUT/PATCH/DELETE.
- **CORS is an allow-list:** only origins listed in \`CORS_ORIGINS\` may call the API from a browser.
- **Secrets are required in production:** \`SESSION_SECRET\`, \`CSRF_SECRET\` and \`JWT_SECRET\`
  (32+ characters each), or \`websec()\` throws at startup.

For that reason this fix is not applied by "Fix all". \`app.use(helmet())\` alone also
silences this rule.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    for (const app of ctx.apps) {
      // Only apps created in this file: a router or an app passed in from elsewhere may get
      // its headers where it is created.
      if (app.kind !== "app" || app.inferred || !app.declaration) continue;
      if (hasSecurityHeaders(ctx, app.name)) continue;
      const init = t.isVariableDeclarator(app.declaration)
        ? app.declaration.init
        : app.declaration.right;
      const setup = websecSetupFix(ctx, app);
      reports.push({
        node: init ?? app.declaration,
        message: `Express app "${app.name}" has no security headers middleware (helmet or websec-kit).`,
        ...(setup ? { fix: setup.fix } : {}),
      });
    }
    return reports;
  },
};
