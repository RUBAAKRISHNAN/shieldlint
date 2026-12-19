import type { Scope } from "@babel/traverse";
import * as t from "@babel/types";
import { addProps, insertArgAfter } from "../fixes/edits.js";
import type { Fix, Rule, RuleReport } from "../types.js";
import { getProp, hasSpread, apiOf, resolveObject } from "./api.js";

/** HS256 needs a key of at least 256 bits (32 bytes). */
const MIN_SECRET = 32;
const ALGORITHMS = `algorithms: ["HS256"]`;

/** A secret written in this file: inline, or through `const SECRET = "..."`. */
function literalSecret(
  node: t.Node | undefined,
  scope: Scope,
): { value: string; inline: boolean } | null {
  if (t.isStringLiteral(node)) return { value: node.value, inline: true };
  if (!t.isIdentifier(node)) return null;
  const decl = scope.getBinding(node.name)?.path;
  const init = decl?.isVariableDeclarator() ? decl.node.init : null;
  return t.isStringLiteral(init) ? { value: init.value, inline: false } : null;
}

export const sl012: Rule = {
  id: "SL012",
  name: "weak-jwt",
  severity: "warning",
  description: "jwt.verify needs an algorithms list; jwt.sign needs a long, private secret.",
  explanation: `### Weak JWT settings

**What is wrong:** \`jwt.verify\` is called without \`algorithms\`, or \`jwt.sign\` uses a secret that is
short or written in the code.

**Why it is dangerous:** the token itself says which algorithm to use. Without a fixed list, the
server trusts that choice, which has led to real "algorithm confusion" attacks. Recent versions of
\`jsonwebtoken\` limit the choice by key type, but naming the algorithm is still the safe habit. A
short secret can be guessed offline: one captured token is enough to try billions of secrets.

**Example attack:** the attacker runs a password cracker on their own token, finds the secret
\`"secret123"\`, and signs \`{ "id": 1, "role": "admin" }\`. The server accepts it.

**Fix:**

\`\`\`js
const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
const token = jwt.sign({ id }, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: "15m" });
\`\`\`

Create a secret with \`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"\`.
If your tokens use a public/private key pair, list that algorithm instead (for example \`RS256\`).`,

  check(ctx) {
    const reports: RuleReport[] = [];
    // HS256 would be the wrong fix in a file that works with another algorithm.
    const otherAlgorithm = /\b((RS|ES|PS)(256|384|512)|HS(384|512)|EdDSA)\b/.test(ctx.code);

    for (const call of ctx.calls) {
      const api = apiOf(ctx, call);
      if (!api || (api.fn !== "verify" && api.fn !== "sign")) continue;
      const unbound = api.module === null && /^(jwt|jsonwebtoken)\.\w+$/.test(api.name);
      if (api.module !== "jsonwebtoken" && !unbound) continue;
      const args = call.node.arguments;
      const key = args[1];
      if (!key || args.some((a) => t.isSpreadElement(a))) continue;

      if (api.fn === "sign") {
        const secret = literalSecret(key, call.scope);
        // A long secret in a variable is SL003's finding; don't report it a second time here.
        if (!secret || (!secret.inline && secret.value.length >= MIN_SECRET)) continue;
        reports.push({
          node: key,
          message: secret.inline
            ? "jwt.sign uses a secret written in the code: anyone who sees it can create valid tokens."
            : `jwt.sign uses a ${secret.value.length}-character secret: use at least ${MIN_SECRET} random characters.`,
          suggestion: `jwt.sign(payload, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: "15m" });`,
        });
        continue;
      }

      const third = t.isFunction(args[2]) ? undefined : args[2]; // verify(token, key, callback)
      const options = resolveObject(third, call.scope);
      // Already set, or options (or a callback) in a variable we can't see into.
      if (third && (!options || hasSpread(options) || getProp(options, "algorithms"))) continue;

      const publicKey = t.isFunction(key) || /public|cert|pem|rsa|jwk|getkey/i.test(ctx.text(key));
      let fix: Fix | undefined;
      if (!otherAlgorithm && !publicKey) {
        const edit = options
          ? addProps(ctx, options, ALGORITHMS)
          : insertArgAfter(ctx, key, `{ ${ALGORITHMS} }`);
        if (edit) fix = { title: `Add { ${ALGORITHMS} }`, edits: [edit] };
      }
      reports.push({
        node: call.node,
        message: "jwt.verify does not say which algorithms it accepts: add an algorithms list.",
        ...(fix
          ? { fix }
          : {
              suggestion: `// Use the algorithm your tokens are signed with\njwt.verify(token, key, { algorithms: ["RS256"] });`,
            }),
      });
    }
    return reports;
  },
};
