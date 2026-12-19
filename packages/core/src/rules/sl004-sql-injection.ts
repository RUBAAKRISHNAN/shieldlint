import type { Scope } from "@babel/traverse";
import * as t from "@babel/types";
import { propertyName, unwrap, type ScanContext } from "../context.js";
import { placeholderChoices } from "../fixes/sqlPlaceholders.js";
import type { Rule, RuleReport } from "../types.js";

/** Methods that run a SQL string. */
const SQL_METHODS = new Set(["query", "execute", "raw"]);
/** Methods that only ever take raw SQL, so no "does it look like SQL" check is needed. */
const RAW_ONLY = new Set([
  "$queryRawUnsafe",
  "$executeRawUnsafe",
  "whereRaw",
  "orWhereRaw",
  "havingRaw",
  "orderByRaw",
  "joinRaw",
  "fromRaw",
]);

/** Text that looks like SQL. Strict enough that log messages and GraphQL don't match. */
const SQL_SHAPE =
  /\b(select\b[\s\S]*\bfrom|insert\s+into|update\b[\s\S]*\bset|delete\s+from|where|order\s+by|group\s+by|values\s*\(|create\s+table|drop\s+table|union\s+select)\b/i;

interface StringInfo {
  /** The constant text pieces we could see, joined. */
  literal: string;
  /** Some piece comes from the request. */
  tainted: boolean;
}

/**
 * Look at how the SQL string is built. Follows a variable back to its declaration and to
 * every `sql += ...` / `sql = ...` that changes it, because queries are often built in steps:
 *   let sql = "SELECT * FROM users WHERE 1=1";
 *   if (name) sql += " AND name = '" + name + "'";
 */
function analyse(
  ctx: ScanContext,
  node: t.Node,
  scope: Scope,
  seen = new Set<t.Node>(),
): StringInfo {
  node = unwrap(node);
  if (seen.has(node) || seen.size > 50) return { literal: "", tainted: false };
  seen.add(node);

  const merge = (parts: StringInfo[]): StringInfo => ({
    literal: parts.map((p) => p.literal).join(" "),
    tainted: parts.some((p) => p.tainted),
  });

  if (t.isStringLiteral(node)) return { literal: node.value, tainted: false };
  if (t.isTemplateLiteral(node)) {
    return merge([
      { literal: node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(" "), tainted: false },
      ...node.expressions.map((e) => analyse(ctx, e, scope, seen)),
    ]);
  }
  if (t.isBinaryExpression(node) && node.operator === "+") {
    return merge([analyse(ctx, node.left, scope, seen), analyse(ctx, node.right, scope, seen)]);
  }
  if (t.isIdentifier(node)) {
    const binding = scope.getBinding(node.name);
    if (binding?.path.isVariableDeclarator() && binding.path.node.init) {
      const parts = [analyse(ctx, binding.path.node.init, binding.path.scope, seen)];
      for (const v of binding.constantViolations) {
        if (v.isAssignmentExpression() && (v.node.operator === "=" || v.node.operator === "+=")) {
          parts.push(analyse(ctx, v.node.right, v.scope, seen));
        }
      }
      // Don't fall back to isTainted(node) here: `const q = { text, values: [id] }` makes `q`
      // "contain" taint, but only its `text` is SQL, and analysing the init already checks that.
      return merge(parts);
    }
    return { literal: "", tainted: ctx.isTaintedNode(node, scope) };
  }
  // pg-style query config object: { text: "...", values: [...] }. Only `text`/`sql` matters.
  if (t.isObjectExpression(node)) {
    const prop = node.properties.find(
      (p): p is t.ObjectProperty =>
        t.isObjectProperty(p) &&
        t.isIdentifier(p.key) &&
        (p.key.name === "text" || p.key.name === "sql"),
    );
    return prop ? analyse(ctx, prop.value, scope, seen) : { literal: "", tainted: false };
  }
  // An array is a list of bound parameters, never SQL text.
  if (t.isArrayExpression(node)) return { literal: "", tainted: false };
  return { literal: "", tainted: ctx.isTaintedNode(node, scope) };
}

/**
 * Can a placeholder stand for this value? Not when it may hold a piece of SQL (`cond`, a string
 * with quotes in it) or was escaped by hand: the database would then get the extra quotes.
 */
function isPlainValue(ctx: ScanContext, node: t.Expression, scope: Scope, inQuotes: boolean) {
  if (/escape|replace/i.test(ctx.text(node))) return false;
  const info = analyse(ctx, node, scope);
  if (/['"`%]/.test(info.literal) || SQL_SHAPE.test(info.literal)) return false;
  if (info.tainted || inQuotes) return true;
  // Untainted and without quotes could be `NOW()` or a column name, except for these.
  const value = unwrap(node);
  if (t.isCallExpression(value))
    return t.isIdentifier(value.callee) && /^(Number|parseInt|parseFloat)$/.test(value.callee.name);
  let root: t.Node = value;
  while (t.isMemberExpression(root) || t.isOptionalMemberExpression(root)) root = root.object;
  return ctx.isRequestObject(root, scope);
}

export const sl004: Rule = {
  id: "SL004",
  name: "sql-injection",
  severity: "error",
  description: "Request data must not be concatenated into SQL strings.",
  explanation: `### SQL injection

**What is wrong:** a value from the request (\`req.body\`, \`req.query\`, \`req.params\`...) is
pasted into a SQL string with \`+\` or a template literal, and the string is run with
\`query\` / \`execute\` / \`raw\`.

**Why it is dangerous:** the database can't tell your SQL from the attacker's. They can read every
table, log in without a password, change or delete data, and sometimes run commands on the server.

**Example attack:** with \`"SELECT * FROM users WHERE name = '" + req.query.name + "'"\`, the
request \`?name=' OR '1'='1\` returns every user, and \`?name='; DROP TABLE users; --\` deletes the table.

**Fix:** use placeholders and pass the values separately; the driver sends them as data, never as SQL:

\`\`\`js
// pg (node-postgres)
await db.query("SELECT * FROM users WHERE name = $1", [req.query.name]);
// mysql2
await db.execute("SELECT * FROM users WHERE name = ?", [req.query.name]);
// knex
await knex.raw("SELECT * FROM users WHERE name = ?", [req.query.name]);
// Prisma: use the tagged template, never $queryRawUnsafe with user input
await prisma.$queryRaw\`SELECT * FROM users WHERE name = \${req.query.name}\`;
\`\`\`

Table and column names can't be placeholders: check them against a fixed allow-list.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    for (const call of ctx.calls) {
      const callee = call.node.callee;
      if (!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) continue;
      const method = propertyName(callee);
      if (!method || (!SQL_METHODS.has(method) && !RAW_ONLY.has(method))) continue;
      const arg = call.node.arguments[0];
      if (!arg || t.isSpreadElement(arg) || t.isArgumentPlaceholder(arg)) continue;

      const info = analyse(ctx, arg, call.scope);
      if (!info.tainted) continue;
      if (!RAW_ONLY.has(method) && !SQL_SHAPE.test(info.literal)) continue;

      reports.push({
        node: arg,
        message: `SQL injection: request data is built into the SQL string passed to ${method}(). Use placeholders.`,
        choices: placeholderChoices(ctx, call, (value, scope, inQuotes) =>
          isPlainValue(ctx, value, scope, inQuotes),
        ),
        suggestion:
          method === "$queryRawUnsafe" || method === "$executeRawUnsafe"
            ? "await prisma.$queryRaw`SELECT * FROM users WHERE id = ${id}`; // tagged template = parameterised"
            : `// Placeholders + a values array (pg: $1, $2 / mysql & knex: ?)\nawait db.${method}("SELECT * FROM users WHERE id = $1", [id]);`,
      });
    }
    return reports;
  },
};
