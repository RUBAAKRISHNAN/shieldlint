import * as t from "@babel/types";
import type { Rule, RuleReport } from "../types.js";
import { apiOf } from "./api.js";

const VM_FUNCTIONS = new Set([
  "runInContext",
  "runInNewContext",
  "runInThisContext",
  "compileFunction",
  "Script",
]);

export const sl006: Rule = {
  id: "SL006",
  name: "code-injection",
  severity: "error",
  description: "Request data must not be run as code (eval, new Function, vm).",
  explanation: `### Code injection

**What is wrong:** a value from the request is executed as JavaScript with \`eval\`,
\`new Function\` or \`vm.runIn*\`.

**Why it is dangerous:** the attacker's text runs inside your server process, with everything it can
reach: environment variables, the database, the file system. Node's \`vm\` module is **not** a
security sandbox; its own documentation says so.

**Example attack:** for a calculator that does \`eval(req.query.expr)\`, the request
\`?expr=process.env.JWT_SECRET\` returns your secret. The same trick can start any program on the
server.

**Fix:** never run user input as code. Parse it as data, or choose from a fixed set of operations:

\`\`\`js
const data = JSON.parse(req.body.config); // data, not code
const ops = { add: (a, b) => a + b, sub: (a, b) => a - b };
if (!Object.hasOwn(ops, req.query.op)) return res.status(400).end();
const result = ops[req.query.op](Number(req.query.a), Number(req.query.b));
\`\`\``,

  check(ctx) {
    const reports: RuleReport[] = [];
    for (const p of [...ctx.calls, ...ctx.newExpressions]) {
      const callee = p.node.callee;
      const args = p.node.arguments;
      let label: string | null = null;
      let code: t.Node[] = args.slice(0, 1);

      // `true`: ignore built-in globals, so this asks "did the file define its own eval?"
      if (t.isIdentifier(callee) && !p.scope.hasBinding(callee.name, true)) {
        if (callee.name === "eval") label = "eval()";
        if (callee.name === "Function") {
          label = "new Function()";
          code = args; // every argument is source text: parameter names and body
        }
      }
      if (!label) {
        const api = apiOf(ctx, p);
        const isVm = api?.module === "vm" || (api?.module === null && api.name.startsWith("vm."));
        if (api && isVm && VM_FUNCTIONS.has(api.fn)) label = `vm.${api.fn}`;
      }
      if (!label) continue;
      const bad = code.find((a) =>
        ctx.isTaintedNode(t.isSpreadElement(a) ? a.argument : a, p.scope),
      );
      if (!bad) continue;
      reports.push({
        node: bad,
        message: `Code injection: request data is executed as JavaScript by ${label}.`,
        suggestion:
          "// Treat input as data, or pick from a fixed list of operations\nconst data = JSON.parse(input);",
      });
    }
    return reports;
  },
};
