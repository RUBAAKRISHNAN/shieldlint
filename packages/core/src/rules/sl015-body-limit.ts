import { addProps, insertAt } from "../fixes/edits.js";
import type { Rule, RuleReport } from "../types.js";
import { getProp, hasSpread, apiOf, resolveObject } from "./api.js";

const LIMIT = `limit: "100kb"`;

export const sl015: Rule = {
  id: "SL015",
  name: "json-without-limit",
  severity: "info",
  description: "express.json() should state its body size limit explicitly.",
  explanation: `### JSON body parser without an explicit limit

**What is wrong:** \`express.json()\` / \`bodyParser.json()\` is used without a \`limit\`.

**Why it matters:** the whole body is held in memory and parsed on Node's single thread, so large
bodies are an easy way to slow down or crash a server. Express does have a built-in default of
100 kB, so you are **not unprotected today**. Writing the limit down makes it a visible decision,
instead of something that is raised to \`"50mb"\` for one upload route and forgotten.

**Example attack:** with a limit that is too high, a few dozen parallel 50 MB bodies use up the
server's memory, and it goes down for everybody.

**Fix:**

\`\`\`js
app.use(express.json({ limit: "100kb" }));
app.post("/import", express.json({ limit: "5mb" }), importHandler); // only where it is needed
\`\`\``,

  check(ctx) {
    const reports: RuleReport[] = [];
    for (const call of ctx.calls) {
      const api = apiOf(ctx, call);
      if (api?.fn !== "json") continue;
      const isParser =
        api.module === "express" ||
        api.module === "body-parser" ||
        (api.module === null && /^(express|bodyParser)\.json$/.test(api.name));
      if (!isParser) continue;

      const arg = call.node.arguments[0];
      const options = resolveObject(arg, call.scope);
      if (arg && (!options || hasSpread(options) || getProp(options, "limit"))) continue;
      const end = ctx.toRange(call.node).end;
      const edit = options
        ? addProps(ctx, options, LIMIT)
        : insertAt({ line: end.line, column: end.column - 1 }, `{ ${LIMIT} }`);
      reports.push({
        node: call.node,
        message: `${api.name}() has no explicit body size limit.`,
        fix: { title: `Add { ${LIMIT} }`, edits: [edit] },
      });
    }
    return reports;
  },
};
