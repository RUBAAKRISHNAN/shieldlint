import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { propertyName, unwrap, type ScanContext } from "../context.js";
import { insertAt, replaceNode } from "../fixes/edits.js";
import type { Fix, Rule, RuleReport } from "../types.js";
import { chainRoot } from "./api.js";

const SENDERS = new Set(["send", "json", "jsonp", "end", "write"]);

/** Does this expression contain the raw error or its stack (but not e.g. `err.status`)? */
function leaks(node: t.Node | null | undefined, err: string): boolean {
  if (!node) return false;
  const n = unwrap(node);
  const any = (...nodes: t.Node[]): boolean => nodes.some((x) => leaks(x, err));
  if (t.isIdentifier(n)) return n.name === err;
  if (t.isMemberExpression(n) || t.isOptionalMemberExpression(n))
    return t.isIdentifier(n.object, { name: err }) && propertyName(n) === "stack";
  if (t.isObjectExpression(n))
    return n.properties.some((p) =>
      t.isSpreadElement(p) ? any(p.argument) : t.isObjectProperty(p) && any(p.value),
    );
  if (t.isTemplateLiteral(n)) return any(...n.expressions);
  if (t.isBinaryExpression(n)) return n.operator === "+" && any(n.left, n.right);
  if (t.isLogicalExpression(n)) return any(n.left, n.right);
  if (t.isConditionalExpression(n)) return any(n.consequent, n.alternate);
  if (t.isCallExpression(n)) {
    // err.toString(), String(err), JSON.stringify(err)
    const onError =
      t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.object, { name: err });
    return onError || any(...n.arguments);
  }
  return false;
}

function buildFix(
  ctx: ScanContext,
  call: NodePath<t.CallExpression>,
  arg: t.Node,
  err: string,
  alreadyLogs: boolean,
): Fix | null {
  const method = propertyName(call.node.callee as t.MemberExpression);
  const asJson = method === "json" || method === "jsonp" || t.isObjectExpression(unwrap(arg));
  const text = `"Internal server error"`;
  const edits = [replaceNode(ctx, arg, asJson ? `{ error: ${text} }` : text)];
  if (!alreadyLogs) {
    // Keep the details for yourself: log the error just before answering.
    const stmt = call.getStatementParent();
    if (call.parentPath.isArrowFunctionExpression()) {
      // (err, req, res, next) => res.send(err)  needs a block body to hold two statements.
      if (call.node.extra?.["parenthesized"]) return null;
      const range = ctx.toRange(call.node);
      edits.unshift(insertAt(range.start, `{ console.error(${err}); `));
      edits.push(insertAt(range.end, "; }"));
    } else if (stmt?.parentPath?.isBlockStatement()) {
      const start = ctx.toRange(stmt.node).start;
      edits.unshift(insertAt(start, `console.error(${err});\n${ctx.indentOf(stmt.node)}`));
    } else return null;
  }
  return { title: "Send a generic message and log the error", edits };
}

export const sl013: Rule = {
  id: "SL013",
  name: "error-details-leak",
  severity: "warning",
  description: "Error handlers must not send stack traces or raw errors to the client.",
  explanation: `### Error details sent to the client

**What is wrong:** the Express error handler answers with \`err.stack\` or the whole error object.

**Why it is dangerous:** stack traces show file paths, library names and versions. Database errors
often contain the SQL, table names, and sometimes the data itself. That is a free map for an
attacker, who can trigger errors on purpose.

**Example attack:** sending a broken id returns
\`QueryFailedError: ... FROM "users" WHERE "reset_token" = ...\`. The attacker now knows the table, the
column, and that the input reaches SQL.

**Fix:** log the details on the server and send a generic message:

\`\`\`js
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});
\`\`\`

Handlers that check \`NODE_ENV\` before showing details are not reported.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    for (const call of ctx.calls) {
      const callee = call.node.callee;
      if (!t.isMemberExpression(callee) || !SENDERS.has(propertyName(callee) ?? "")) continue;
      const handler = ctx.enclosingHandler(call);
      if (!handler?.isErrorHandler || !handler.errName || !handler.resName) continue;
      if (chainRoot(callee) !== handler.resName) continue; // res.send(), res.status(500).json()

      const err = handler.errName;
      const arg = call.node.arguments.find((a) => leaks(a, err));
      if (!arg) continue;
      const text = ctx.text(handler.fn.node);
      if (/NODE_ENV|get\(["'`]env["'`]\)|\bis_?(dev|prod)/i.test(text)) continue;
      const fix = buildFix(ctx, call, arg, err, /\b(console|log|logger)\b\s*[.(]/.test(text));
      reports.push({
        node: arg,
        message: "The error handler sends internal error details to the client.",
        ...(fix ? { fix } : {}),
      });
    }
    return reports;
  },
};
