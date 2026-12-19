import * as t from "@babel/types";
import type { Rule, RuleReport } from "../types.js";
import { getProp, apiOf, resolveObject } from "./api.js";

/** Always run their string through a shell. */
const SHELL = new Set(["exec", "execSync"]);
/** Only use a shell with `{ shell: true }`. */
const NO_SHELL = new Set(["spawn", "spawnSync", "execFile", "execFileSync"]);

export const sl007: Rule = {
  id: "SL007",
  name: "command-injection",
  severity: "error",
  description: "Request data must not be put into shell commands.",
  explanation: `### Command injection

**What is wrong:** a value from the request becomes part of a command line that runs in a shell
(\`exec\`, \`execSync\`, or \`spawn\` with \`shell: true\`).

**Why it is dangerous:** shells give characters like \`;\`, \`|\`, \`&&\` and \`$( )\` a special
meaning, so the attacker can end your command and start their own, with your server's permissions.

**Example attack:** for \`exec("ping -c 1 " + req.query.host)\`, the request \`?host=x; cat .env\`
also prints your secrets.

**Fix:** use \`execFile\` with an array of arguments. No shell is involved, so the value stays one
single argument:

\`\`\`js
const { execFile } = require("node:child_process");
execFile("ping", ["-c", "1", "--", req.query.host], callback);
\`\`\`

Also check the value against an allow-list: \`execFile\` stops shell tricks, but a value starting
with \`-\` can still be read as an option (that is what \`--\` prevents).`,

  check(ctx) {
    const reports: RuleReport[] = [];
    for (const call of ctx.calls) {
      const api = apiOf(ctx, call);
      if (!api || (!SHELL.has(api.fn) && !NO_SHELL.has(api.fn))) continue;
      // regex.exec(...) and db.exec(...) are something else: require child_process, or a bare
      // exec() in a snippet that has no import line.
      const bare = api.module === null && api.name === api.fn && !call.scope.hasBinding(api.fn);
      if (api.module !== "child_process" && !bare) continue;

      const args = call.node.arguments;
      let candidates: t.Node[] = args.slice(0, 1);
      if (NO_SHELL.has(api.fn)) {
        const options = args.slice(1).map((a) => resolveObject(a, call.scope));
        const shell = options
          .map((o) => (o ? getProp(o, "shell")?.value : undefined))
          .find(Boolean);
        if (!shell || t.isBooleanLiteral(shell, { value: false })) continue;
        candidates = args.slice(0, 2);
      }
      const bad = candidates.find((a) => ctx.isTaintedNode(a, call.scope));
      if (!bad) continue;
      reports.push({
        node: bad,
        message: `Command injection: request data is part of a shell command run by ${api.fn}().`,
        suggestion: `const { execFile } = require("node:child_process");\n// No shell: each array item is exactly one argument\nexecFile("program", ["--", userValue], callback);`,
      });
    }
    return reports;
  },
};
