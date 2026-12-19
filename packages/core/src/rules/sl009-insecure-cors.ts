import * as t from "@babel/types";
import { BEHAVIOUR_CHANGE, replaceNode } from "../fixes/edits.js";
import type { Rule, RuleReport } from "../types.js";
import { getProp, apiOf, resolveObject } from "./api.js";

const PLACEHOLDER = `["https://app.example.com"] /* TODO: your frontend origins */`;

export const sl009: Rule = {
  id: "SL009",
  name: "insecure-cors",
  severity: "error",
  description: "CORS must not allow every origin together with credentials.",
  explanation: `### CORS allows every site, with cookies

**What is wrong:** \`cors()\` accepts any origin (\`origin: true\` or \`"*"\`) together with
\`credentials: true\`.

**Why it is dangerous:** \`origin: true\` copies whatever site is asking into the response. With
credentials on, any website can call your API **as the logged-in visitor** and read the answers.
(\`"*"\` with credentials is refused by browsers, so it is broken rather than open, and people
usually "fix" it by switching to \`true\`.)

**Example attack:** a user logged in to your app visits evil.com. Its script runs
\`fetch("https://your-api.com/me", { credentials: "include" })\` and reads their private data.

**Fix:** list the origins you trust:

\`\`\`js
app.use(cors({ origin: ["https://app.example.com"], credentials: true }));
\`\`\`

The Quick Fix inserts a placeholder list. Put your real frontend address in it, or your frontend
will be blocked. For that reason it is not applied by "Fix all".`,

  check(ctx) {
    const reports: RuleReport[] = [];
    const seen = new Set<t.Node>();
    for (const call of ctx.calls) {
      const api = apiOf(ctx, call);
      if (api?.module !== "cors" && !(api?.module === null && api.name === "cors")) continue;
      const options = resolveObject(call.node.arguments[0], call.scope);
      if (!options) continue;
      const origin = getProp(options, "origin")?.value;
      const credentials = getProp(options, "credentials")?.value;
      const open =
        t.isStringLiteral(origin, { value: "*" }) || t.isBooleanLiteral(origin, { value: true });
      if (!origin || !open || !t.isBooleanLiteral(credentials, { value: true })) continue;
      if (seen.has(origin)) continue; // one options object used by two cors() calls
      seen.add(origin);
      reports.push({
        node: origin,
        message: `CORS accepts any origin (${ctx.text(origin)}) with credentials: list the origins you trust.`,
        fix: {
          title: "Replace with an allow-list of origins (edit the placeholder)",
          edits: [replaceNode(ctx, origin, PLACEHOLDER)],
          // The placeholder blocks the real frontend until it is edited.
          ...BEHAVIOUR_CHANGE,
        },
      });
    }
    return reports;
  },
};
