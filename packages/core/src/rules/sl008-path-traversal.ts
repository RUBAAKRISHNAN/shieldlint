import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { propertyName, type ScanContext } from "../context.js";
import type { Rule, RuleReport } from "../types.js";
import { escapeRegExp, getProp, handlerText, apiOf, resolveObject } from "./api.js";

const FS_FUNCTIONS = new Set(["readFile", "readFileSync", "createReadStream"]);

/** What kind of file access is this call, if any? */
function fileAccess(ctx: ScanContext, call: NodePath<t.CallExpression>): string | null {
  const callee = call.node.callee;
  if (t.isMemberExpression(callee) && propertyName(callee) === "sendFile") {
    const second = call.node.arguments[1];
    if (second && !t.isFunction(second)) {
      // With `root`, Express itself refuses paths that leave the folder.
      const options = resolveObject(second, call.scope);
      if (!options || getProp(options, "root")) return null;
    }
    return "res.sendFile()";
  }
  const api = apiOf(ctx, call);
  if (!api || !FS_FUNCTIONS.has(api.fn)) return null;
  const isFs =
    /^fs(\/promises)?$/.test(api.module ?? "") ||
    (api.module === null && /^(fs|fsp)\./.test(api.name));
  return isFs ? `${api.fn}()` : null;
}

export const sl008: Rule = {
  id: "SL008",
  name: "path-traversal",
  severity: "error",
  description: "Request data must not decide which file path is read.",
  explanation: `### Path traversal

**What is wrong:** a file path is built from request data and then read with \`res.sendFile\`,
\`fs.readFile\` or \`fs.createReadStream\`.

**Why it is dangerous:** \`../\` walks up out of the folder you meant to share. \`path.join\` does not
help: it resolves the \`../\` for the attacker.

**Example attack:** for \`fs.readFile(path.join("uploads", req.query.name))\`, the request
\`?name=../.env\` returns your secrets.

**Fix:** keep only the file name, and let Express enforce the folder:

\`\`\`js
const path = require("node:path");
res.sendFile(path.basename(req.params.name), { root: path.join(__dirname, "uploads") });
\`\`\`

If you need sub-folders, resolve the path and check that it stayed inside:

\`\`\`js
const root = path.resolve("uploads") + path.sep;
const full = path.resolve(root, req.query.name);
if (!full.startsWith(root)) return res.status(400).end();
\`\`\``,

  check(ctx) {
    const reports: RuleReport[] = [];
    for (const call of ctx.calls) {
      const label = fileAccess(ctx, call); // cheaper than the taint check, so it goes first
      const file = call.node.arguments[0];
      if (!label || !file || !ctx.isTaintedNode(file, call.scope)) continue;
      // `if (!full.startsWith(root)) return` is the standard containment check.
      const checked = new RegExp(`${escapeRegExp(ctx.text(file))}\\s*\\.startsWith\\(`);
      if (checked.test(handlerText(ctx, call))) continue;
      reports.push({
        node: file,
        message: `Path traversal: request data decides the path read by ${label}, so "../" can reach any file.`,
        suggestion: `// Keep only the file name and fix the folder\nres.sendFile(path.basename(name), { root: path.join(__dirname, "uploads") });`,
      });
    }
    return reports;
  },
};
