import type { Scope } from "@babel/traverse";
import * as t from "@babel/types";
import { propertyKey, propertyName, TAINT, unwrap, type ScanContext } from "../context.js";
import type { Rule, RuleReport } from "../types.js";
import { escapeRegExp, getProp, handlerText, resolveObject } from "./api.js";
import { isWebsecStack } from "./helpers.js";

/** Mongo / Mongoose methods whose first argument is a filter. */
const FILTER_METHODS = new Set([
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "update",
  "updateOne",
  "updateMany",
  "replaceOne",
  "deleteOne",
  "deleteMany",
  "countDocuments",
]);

/** Operators that treat their operand as a plain value, so an object can't add new operators. */
const VALUE_OPERATORS = new Set(["$eq", "$in", "$nin"]);

/**
 * The part of a filter that may be an attacker-chosen *object*. Strings are harmless here:
 * `{ _id: req.params.id }` can only match an id, but `{ email: req.body.email }` can become
 * `{ email: { $ne: null } }`.
 */
function riskyPart(ctx: ScanContext, node: t.Node, scope: Scope, depth = 0): t.Node | null {
  if (depth > 5) return null;
  const obj = resolveObject(node, scope);
  if (!obj) return ctx.taintOf(node, scope) & TAINT.OBJECT ? unwrap(node) : null;
  for (const p of obj.properties) {
    if (t.isObjectMethod(p)) continue;
    if (t.isObjectProperty(p) && VALUE_OPERATORS.has(propertyKey(p) ?? "")) continue;
    const risky = riskyPart(ctx, t.isSpreadElement(p) ? p.argument : p.value, scope, depth + 1);
    if (risky) return risky;
  }
  return null;
}

/** Prisma / Sequelize use `{ where: ... }`; they are not Mongo filters. */
function isSqlOrmCall(args: t.Node[], scope: Scope): boolean {
  return args.some((a) => {
    const obj = resolveObject(a, scope);
    return !!obj && (!!getProp(obj, "where") || !!getProp(obj, "data"));
  });
}

/** Input is already cleaned for the whole app: websec-kit or express-mongo-sanitize. */
function keysAreBlocked(ctx: ScanContext): boolean {
  return ctx.middleware.some((m) =>
    m.args.some((a) => {
      const info = ctx.describe(a);
      return isWebsecStack(info) || /mongo-?sanitize/i.test(`${info?.module} ${info?.name}`);
    }),
  );
}

export const sl005: Rule = {
  id: "SL005",
  name: "nosql-injection",
  severity: "error",
  description: "Request objects must not be passed straight into MongoDB filters.",
  explanation: `### NoSQL injection

**What is wrong:** a value from \`req.body\` or \`req.query\` goes straight into a MongoDB /
Mongoose filter. It looks like a string, but JSON bodies can contain **objects**.

**Why it is dangerous:** MongoDB treats objects with \`$\` keys as query operators, so the attacker
decides what the query means: skip the password check, match every user, or delete everything.

**Example attack:** for \`User.findOne({ email: req.body.email, password: req.body.password })\`,
send \`{ "email": "admin@site.com", "password": { "$ne": null } }\`. "Password is not null" is true,
so the attacker is logged in as the admin.

**Fix:** make sure the value is a string before it reaches the filter:

\`\`\`js
const user = await User.findOne({ email: String(req.body.email) });
// or force a plain comparison:
const user = await User.findOne({ email: { $eq: req.body.email } });
\`\`\`

Validating the body with a schema (zod, joi) also works, and \`websec-kit\` blocks \`$\` keys for the
whole app. \`req.params\` values are always strings, so this rule ignores them.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    if (keysAreBlocked(ctx)) return reports;
    for (const call of ctx.calls) {
      const callee = call.node.callee;
      if (!t.isMemberExpression(callee)) continue;
      const method = propertyName(callee);
      const [filter, second] = call.node.arguments;
      if (!method || !FILTER_METHODS.has(method) || !filter || t.isSpreadElement(filter)) continue;
      // _.find(list, fn) and hash.update(data) are not database calls.
      if (t.isFunction(second) || t.isIdentifier(callee.object, { name: "_" })) continue;
      if (method === "update" && (!second || !resolveObject(filter, call.scope))) continue;
      if (isSqlOrmCall(call.node.arguments, call.scope)) continue;

      const risky = riskyPart(ctx, filter, call.scope);
      if (!risky) continue;
      const text = ctx.text(risky);
      // `if (typeof email !== "string") return ...` is a valid check.
      const guard = new RegExp(`typeof\\s*\\(?\\s*${escapeRegExp(text)}`);
      if (guard.test(handlerText(ctx, call))) continue;

      reports.push({
        node: risky,
        message: `NoSQL injection: "${text}" may be an object like { "$ne": null } that changes the ${method}() filter. Cast it to a string.`,
        suggestion: t.isObjectExpression(unwrap(filter))
          ? `// Cast to a string so an object can't become a query operator\n${ctx.text(callee)}({ field: String(${text}) });`
          : `// Pick and cast the fields you need instead of passing the whole object\n${ctx.text(callee)}({ email: String(${text}.email) });`,
      });
    }
    return reports;
  },
};
