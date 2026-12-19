import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { propertyName, TAINT, type Handler, type ScanContext } from "../context.js";
import type { Rule, RuleReport } from "../types.js";
import { middlewareBefore } from "./helpers.js";

/** ORM methods that load (or change) one record. */
const LOADERS = new Set([
  "findById",
  "findByIdAndUpdate",
  "findByIdAndDelete",
  "findByPk",
  "findOne",
  "findOneBy",
  "findOneOrFail",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findFirst",
  "findUnique",
  "findUniqueOrThrow",
]);

/** Signs that the handler looks at the logged-in user or checks permissions. */
const USES_USER = [
  /\b_?req(uest)?\??\.(user|auth|session|userId|account)\b/,
  /\{[^}]*\b(user|auth|session)\b[^}]*\}\s*=\s*_?req\b/, // const { user } = req
  /\blocals\b|currentUser|owner|authori[sz]|permission|isAdmin/i,
  /\bcan[A-Z]\w*\(/, // canEdit(user, post)
];
const AUTHZ_MIDDLEWARE = /owner|admin|authori[sz]|permission|role|policy|\bcan(?=[A-Z])/i;

/** Is an id from the URL (`req.params.id`, or an alias of it) used anywhere in the arguments? */
function usesParamId(ctx: ScanContext, call: NodePath<t.CallExpression>): boolean {
  let found = false;
  for (const arg of call.node.arguments) {
    t.traverseFast(arg, (n) => {
      const name = t.isMemberExpression(n) ? propertyName(n) : t.isIdentifier(n) ? n.name : null;
      if (found || !name || !/(^id|Id|_id|ID)$/.test(name)) return;
      if (ctx.taintOf(n, call.scope) & TAINT.params) found = true;
    });
  }
  return found;
}

/** requireOwner, isAdmin, authorize("editor") ... in front of the handler's route. */
function hasAuthzMiddleware(ctx: ScanContext, handler: Handler): boolean {
  const matches = (a: NodePath<t.Node>): boolean =>
    AUTHZ_MIDDLEWARE.test(ctx.describe(a)?.name ?? "") ||
    (t.isIdentifier(a.node) && AUTHZ_MIDDLEWARE.test(a.node.name));
  return ctx.routes.some((route) => {
    const last = route.args[route.args.length - 1];
    if (!last || ctx.resolveFunction(last)?.node !== handler.fn.node) return false;
    return (
      route.args.slice(0, -1).some(matches) ||
      middlewareBefore(ctx, route).some((m) => m.args.some(matches))
    );
  });
}

function checksUser(ctx: ScanContext, handler: Handler): boolean {
  const first = handler.fn.node.params[0];
  // ({ params, user }, res) => ...
  if (t.isObjectPattern(first) && /\b(user|auth|session)\b/.test(ctx.text(first))) return true;
  const body = ctx.text(handler.fn.node);
  return USES_USER.some((re) => re.test(body)) || hasAuthzMiddleware(ctx, handler);
}

export const sl014: Rule = {
  id: "SL014",
  name: "possible-idor",
  severity: "info",
  description: "Records loaded by an id from the URL should be checked against the logged-in user.",
  explanation: `### Possible IDOR: no ownership check

**What is wrong:** the handler loads a record using the id in the URL, and nothing in it looks at
who is logged in (\`req.user\`).

**Why it is dangerous:** being logged in is not the same as being allowed to see *this* record. If
the id is all you need, users can read or change each other's data. This is called IDOR (Insecure
Direct Object Reference), a form of broken access control, the top risk in the OWASP Top 10.

**Example attack:** your invoice is at \`/invoices/1041\`. You open \`/invoices/1042\` and see somebody
else's invoice. A small script downloads all of them.

**Fix:** put the owner in the query, so other people's records are simply not found:

\`\`\`js
app.get("/invoices/:id", requireLogin, async (req, res) => {
  const invoice = await Invoice.findOne({ _id: req.params.id, ownerId: req.user.id });
  if (!invoice) return res.status(404).end();
  res.json(invoice);
});
\`\`\`

ShieldLint can't know whether a record is meant to be public, so this is only a hint. If it is
public, silence it with \`// shieldlint-disable-next-line SL014\`.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    const done = new Set<Handler>();
    for (const call of ctx.calls) {
      const callee = call.node.callee;
      if (!t.isMemberExpression(callee) || !LOADERS.has(propertyName(callee) ?? "")) continue;
      const handler = ctx.enclosingHandler(call);
      if (!handler || done.has(handler) || !usesParamId(ctx, call)) continue;
      done.add(handler); // one hint per handler is enough
      if (checksUser(ctx, handler)) continue;
      reports.push({
        node: call.node,
        message:
          "Possible IDOR: this record is loaded by an id from the URL without checking that it belongs to the logged-in user.",
        suggestion: `const record = await Model.findOne({ _id: req.params.id, ownerId: req.user.id });\nif (!record) return res.status(404).end();`,
      });
    }
    return reports;
  },
};
