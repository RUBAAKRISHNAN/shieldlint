import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { memberName, propertyName, type ScanContext } from "../context.js";
import { replaceNode } from "../fixes/edits.js";
import type { Fix, Rule, RuleReport } from "../types.js";
import { words } from "./helpers.js";

/** Last word of a name that marks a secret: jwtSecret, DB_PASSWORD, githubToken. */
const SECRET_LAST_WORDS = new Set([
  "secret",
  "password",
  "passwd",
  "pwd",
  "pass",
  "passphrase",
  "token",
  "apikey",
  "credentials",
]);
/** Two-word endings: apiKey, ACCESS_KEY, privateKey, client_secret. */
const SECRET_LAST_TWO = new Set([
  "api key",
  "access key",
  "secret key",
  "private key",
  "auth key",
  "signing key",
  "encryption key",
  "master key",
  "app key",
]);

/** Well-known key formats, found anywhere (even in a string with no telling name). */
export const KEY_PATTERNS: { label: string; env: string; re: RegExp }[] = [
  { label: "AWS access key id", env: "AWS_ACCESS_KEY_ID", re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/ },
  {
    label: "Stripe secret key",
    env: "STRIPE_SECRET_KEY",
    re: /\b[sr]k_(live|test)_[0-9a-zA-Z]{20,}\b/,
  },
  {
    label: "GitHub token",
    env: "GITHUB_TOKEN",
    re: /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/,
  },
];

/** Names of wrapper objects that add nothing to an env var name: `config.secret` -> SECRET. */
const GENERIC = new Set([
  "config",
  "conf",
  "cfg",
  "settings",
  "options",
  "opts",
  "env",
  "module",
  "exports",
  "this",
  "process",
]);

export function isSecretName(name: string): boolean {
  const w = words(name);
  const last = w[w.length - 1] ?? "";
  const lastTwo = w.slice(-2).join(" ");
  return SECRET_LAST_WORDS.has(last) || SECRET_LAST_TWO.has(lastTwo);
}

/** Values that are clearly not real secrets: empty, prose, placeholders like "<API_KEY>" or "****". */
function looksLikeRealSecret(value: string): boolean {
  if (value.length < 4 || /\s/.test(value)) return false;
  if (/^(<.*>|\{\{.*\}\}|\$\{.*\}|\*+|x+|\.+)$/i.test(value)) return false;
  return true;
}

function toEnvName(parts: string[]): string {
  const name = parts
    .flatMap((p) => words(p))
    .join("_")
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "");
  return /^[0-9]/.test(name) ? `_${name}` : name || "SECRET";
}

export function stringValue(node: t.Node | null | undefined): string | null {
  if (t.isStringLiteral(node)) return node.value;
  if (t.isTemplateLiteral(node) && node.expressions.length === 0) {
    return node.quasis.map((q) => q.value.cooked ?? "").join("");
  }
  return null;
}

/** `process.env.X || "fallback"` / `?? "fallback"`: the literal fallback is a hard-coded secret. */
function envFallback(node: t.Node | null | undefined): { env: string; literal: t.Node } | null {
  if (!t.isLogicalExpression(node) || node.operator === "&&") return null;
  const env = memberName(node.left);
  if (!env?.startsWith("process.env.")) return null;
  return stringValue(node.right) !== null ? { env, literal: node.right } : null;
}

/**
 * The name a value is assigned to, used both to detect secrets and to name the env var:
 *   const jwtSecret = "..."            -> ["jwtSecret"]
 *   config.db.password = "..."         -> ["db", "password"]
 *   const db = { password: "..." }     -> ["db", "password"]
 *   app.use(session({ secret: "..." })) -> ["session", "secret"]
 */
function nameParts(path: NodePath<t.Node>): string[] {
  const node = path.node;
  if (t.isVariableDeclarator(node) && t.isIdentifier(node.id)) return [node.id.name];
  if (t.isAssignmentExpression(node)) {
    const n = memberName(node.left);
    return n ? n.split(".").filter((p) => !GENERIC.has(p)) : [];
  }
  if (t.isObjectProperty(node) || t.isClassProperty(node)) {
    const key = t.isIdentifier(node.key) && !node.computed ? node.key.name : stringValue(node.key);
    if (!key) return [];
    const parts = [key];
    // Walk out through enclosing object literals to find a meaningful prefix.
    let cur: NodePath<t.Node> | null = path.parentPath;
    while (cur) {
      if (cur.isObjectExpression()) {
        cur = cur.parentPath;
        continue;
      }
      if (cur.isObjectProperty()) {
        const k = t.isIdentifier(cur.node.key) ? cur.node.key.name : stringValue(cur.node.key);
        if (k && !GENERIC.has(k)) parts.unshift(k);
        cur = cur.parentPath;
        continue;
      }
      if (
        cur.isVariableDeclarator() &&
        t.isIdentifier(cur.node.id) &&
        !GENERIC.has(cur.node.id.name)
      ) {
        parts.unshift(cur.node.id.name);
      } else if (cur.isCallExpression()) {
        const callee = cur.node.callee;
        const n = t.isMemberExpression(callee) ? propertyName(callee) : memberName(callee);
        if (n && !GENERIC.has(n)) parts.unshift(n);
      }
      break;
    }
    return parts;
  }
  return [];
}

/** The value expression of a declarator / assignment / property. */
function valueOf(node: t.Node): t.Node | null | undefined {
  if (t.isVariableDeclarator(node)) return node.init;
  if (t.isAssignmentExpression(node)) return node.right;
  if (t.isObjectProperty(node) || t.isClassProperty(node)) return node.value;
  return null;
}

function isTestFile(filename: string | undefined): boolean {
  return !!filename && /(\.(test|spec)\.[cm]?[jt]sx?$|[\\/]__tests__[\\/])/.test(filename);
}

/**
 * Never part of "Fix all": the edit deletes the secret's value from the file, and the app stops
 * working until the variable is set. One deliberate click per secret.
 */
const ONE_BY_ONE = { excludeFromFixAll: true } as const;

function envFix(ctx: ScanContext, node: t.Node, env: string): Fix {
  return {
    title: `Read the secret from ${env} (and add it to your .env file)`,
    edits: [replaceNode(ctx, node, env)],
    ...ONE_BY_ONE,
  };
}

export const sl003: Rule = {
  id: "SL003",
  name: "hardcoded-secret",
  severity: "error",
  description: "Secrets, passwords, tokens and API keys must not be written in source code.",
  explanation: `### Hard-coded secret

**What is wrong:** a secret (JWT/session secret, password, API key, token) is written directly in
the source code.

**Why it is dangerous:** source code is copied everywhere: git history, CI logs, Docker images,
laptops, public forks. Anyone who sees it can sign their own JWTs (and log in as any user), call
paid APIs on your account, or read your database. Removing it later does not remove it from git
history.

**Example attack:** a leaked \`JWT_SECRET = "supersecret"\` lets an attacker sign
\`{ "id": 1, "role": "admin" }\` and send it as a valid token.

**Fix:** read it from the environment, and fail fast at startup if it is missing, so the app
never runs with an empty secret:

\`\`\`js
if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is not set");
const jwtSecret = process.env.JWT_SECRET;
\`\`\`

In TypeScript the check also narrows \`process.env.JWT_SECRET\` from \`string | undefined\` to
\`string\`, so no \`!\` is needed. Keep the value in an untracked \`.env\` file:

\`\`\`bash
# .env  (add .env to .gitignore; commit a .env.example without real values)
JWT_SECRET=<a long random value>
\`\`\`

If the secret was ever committed, **rotate it**: treat the old value as public.`,

  check(ctx) {
    const reports: RuleReport[] = [];
    const reported = new Set<t.Node>();
    const severity = isTestFile(ctx.options.filename) ? ("info" as const) : undefined;
    const add = (r: RuleReport): void => {
      if (reported.has(r.node)) return;
      reported.add(r.node);
      reports.push(severity ? { ...r, severity } : r);
    };

    // 1. Named secrets: `const jwtSecret = "..."`, `{ password: "..." }`, `cfg.apiKey = "..."`.
    const named: NodePath<t.Node>[] = [...ctx.declarators, ...ctx.assignments, ...ctx.properties];
    for (const p of named) {
      if (t.isAssignmentExpression(p.node) && p.node.operator !== "=") continue;
      const parts = nameParts(p);
      const last = parts[parts.length - 1];
      if (!last || !isSecretName(last)) continue;
      const value = valueOf(p.node);

      const fallback = envFallback(value);
      if (fallback && value) {
        const literal = stringValue(fallback.literal) ?? "";
        if (!looksLikeRealSecret(literal)) continue;
        add({
          node: fallback.literal,
          message: `Hard-coded fallback secret for ${fallback.env}: if the variable is unset, everyone knows the value.`,
          fix: {
            title: `Remove the hard-coded fallback (require ${fallback.env})`,
            edits: [replaceNode(ctx, value, fallback.env)],
            ...ONE_BY_ONE,
          },
        });
        continue;
      }

      const literal = stringValue(value);
      if (literal === null || !value || !looksLikeRealSecret(literal)) continue;
      const env = `process.env.${toEnvName(parts)}`;
      add({
        node: value,
        message: `Hard-coded secret in "${parts.join(".")}": move it to an environment variable.`,
        fix: envFix(ctx, value, env),
      });
    }

    // 2. Known key formats anywhere, even without a telling name.
    const scanLiteral = (node: t.StringLiteral | t.TemplateLiteral): void => {
      if (reported.has(node)) return;
      const value = stringValue(node);
      if (value === null) return;
      for (const k of KEY_PATTERNS) {
        const m = k.re.exec(value);
        if (!m) continue;
        const whole = m[0] === value;
        add({
          node,
          message: `Hard-coded ${k.label} found: move it to process.env.${k.env} and rotate it.`,
          ...(whole ? { fix: envFix(ctx, node, `process.env.${k.env}`) } : {}),
        });
        return;
      }
    };
    // Cheap pre-check on the raw text so most files never walk the tree for this.
    if (/AKIA|ASIA|[sr]k_(live|test)_|gh[pousr]_|github_pat_/.test(ctx.code)) {
      t.traverseFast(ctx.ast.program, (node) => {
        if (t.isStringLiteral(node) || t.isTemplateLiteral(node)) scanLiteral(node);
      });
    }
    return reports;
  },
};
