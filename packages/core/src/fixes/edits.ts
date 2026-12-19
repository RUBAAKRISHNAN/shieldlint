/**
 * Builders for minimal text edits. Every fix is a few inserts/replacements; we never
 * reprint the AST, so the user's formatting and comments are left untouched.
 */
import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { ScanContext } from "../context.js";
import type { Position, TextEdit } from "../types.js";

export function insertAt(pos: Position, text: string): TextEdit {
  return { range: { start: pos, end: pos }, newText: text };
}

export function replaceNode(ctx: ScanContext, node: t.Node, text: string): TextEdit {
  return { range: ctx.toRange(node), newText: text };
}

/** Insert whole lines after the last line of `node` (after any trailing comment on that line). */
export function insertLinesAfter(ctx: ScanContext, node: t.Node, lines: string[]): TextEdit {
  const lastLine = (node.loc?.end.line ?? 1) - 1;
  const column = (ctx.lines[lastLine] ?? "").replace(/\r$/, "").length;
  return insertAt({ line: lastLine, column }, lines.map((l) => "\n" + l).join(""));
}

/** Insert whole lines before the first line of `node`. */
export function insertLinesBefore(ctx: ScanContext, node: t.Node, lines: string[]): TextEdit {
  const line = (node.loc?.start.line ?? 1) - 1;
  return insertAt({ line, column: 0 }, lines.map((l) => l + "\n").join(""));
}

/** True when a statement is alone on its lines (only whitespace around it), so it can be moved. */
export function ownsItsLines(ctx: ScanContext, node: t.Node): boolean {
  const start = node.loc?.start;
  const end = node.loc?.end;
  if (!start || !end) return false;
  const before = (ctx.lines[start.line - 1] ?? "").slice(0, start.column);
  const after = (ctx.lines[end.line - 1] ?? "").slice(end.column);
  return before.trim() === "" && after.trim() === "";
}

/** Delete the full lines a statement occupies, including the line break. */
export function deleteLines(ctx: ScanContext, node: t.Node): TextEdit {
  const startLine = (node.loc?.start.line ?? 1) - 1;
  const endLine = (node.loc?.end.line ?? 1) - 1;
  return {
    range: { start: { line: startLine, column: 0 }, end: { line: endLine + 1, column: 0 } },
    newText: "",
  };
}

/** Add properties to an object literal: `{ a: 1 }` -> `{ a: 1, b: 2 }`. */
export function addProps(ctx: ScanContext, obj: t.ObjectExpression, props: string): TextEdit {
  const last = obj.properties[obj.properties.length - 1];
  if (!last) return replaceNode(ctx, obj, `{ ${props} }`);
  return insertAt(ctx.toRange(last).end, `, ${props}`);
}

/** Insert an argument after `arg`. Null for `f((x))`, where the node ends before the paren. */
export function insertArgAfter(ctx: ScanContext, arg: t.Node, text: string): TextEdit | null {
  if (arg.extra?.["parenthesized"]) return null;
  return insertAt(ctx.toRange(arg).end, `, ${text}`);
}

/**
 * An import/require line for `{ name }` from `source`, in the file's own style
 * (ESM `import` vs CommonJS `require`), placed after the existing imports.
 */
export function importEdit(ctx: ScanContext, source: string, name: string): TextEdit {
  const line =
    ctx.module.style === "esm"
      ? `import { ${name} } from "${source}";`
      : `const { ${name} } = require("${source}");`;
  const at = ctx.module.importInsertLine;
  if (at >= ctx.lines.length) {
    const last = ctx.lines.length - 1;
    return insertAt({ line: last, column: (ctx.lines[last] ?? "").length }, "\n" + line);
  }
  return insertAt({ line: at, column: 0 }, line + "\n");
}

// -----------------------------------------------------------------------------
// websec-kit helpers
// -----------------------------------------------------------------------------

export const WEBSEC = "websec-kit";

/**
 * How to call `websec` in this file: the existing import's local name, or `websec` plus an
 * import edit. Returns null if the name `websec` is already taken by something else.
 */
export function websecCallee(ctx: ScanContext): { callee: string; edits: TextEdit[] } | null {
  for (const [local, imp] of ctx.module.imports) {
    if (imp.source !== WEBSEC) continue;
    if (imp.imported === "websec" || imp.imported === "default")
      return { callee: local, edits: [] };
    if (imp.imported === "*") return { callee: `${local}.websec`, edits: [] };
  }
  if (ctx.program.scope.hasBinding("websec")) return null;
  return { callee: "websec", edits: [importEdit(ctx, WEBSEC, "websec")] };
}

/** A name not yet used in the file: `security`, then `securityStack`, `security2`, ... */
export function freeName(ctx: ScanContext, base: string): string {
  const taken = (n: string): boolean =>
    ctx.program.scope.hasBinding(n) ||
    ctx.declarators.some((d) => t.isIdentifier(d.node.id, { name: n }));
  if (!taken(base)) return base;
  if (!taken(`${base}Stack`)) return `${base}Stack`;
  for (let i = 2; ; i++) if (!taken(`${base}${i}`)) return `${base}${i}`;
}

/** The statement that declares an Express app (`const app = express();`). */
export function declarationStatement(
  ctx: ScanContext,
  decl: t.VariableDeclarator | t.AssignmentExpression,
): NodePath<t.Statement> | null {
  const path =
    ctx.declarators.find((p) => p.node === decl) ?? ctx.assignments.find((p) => p.node === decl);
  return path?.getStatementParent() ?? null;
}

/**
 * Lines that set up websec-kit on an app, inserted right after `const app = express();`.
 * A starter config rather than a bare `websec()`: CORS origins come from an env var, and TODO
 * comments explain the two defaults that change how an existing app behaves.
 */
export function websecSetupLines(
  indent: string,
  callee: string,
  securityName: string,
  app: string,
): string[] {
  return [
    `${indent}// websec-kit: security headers, CORS, rate limiting, CSRF and input checks.`,
    `${indent}// TODO: CSRF protection is on. Browser clients must fetch a token (mount`,
    `${indent}//       ${app}.get("/csrf-token", ${securityName}.csrfRoute())) and send it in the`,
    `${indent}//       x-csrf-token header on POST/PUT/PATCH/DELETE requests.`,
    `${indent}// TODO: in production set SESSION_SECRET, CSRF_SECRET and JWT_SECRET (32+ random`,
    `${indent}//       characters each), or websec() throws at startup.`,
    `${indent}// TODO: set CORS_ORIGINS to your frontend origins, comma-separated`,
    `${indent}//       (e.g. https://app.example.com). Empty = no cross-origin requests allowed.`,
    `${indent}const ${securityName} = ${callee}({`,
    `${indent}  cors: { origins: process.env.CORS_ORIGINS?.split(",") ?? [] },`,
    `${indent}});`,
    `${indent}${app}.use(${securityName});`,
  ];
}

/** Fix flags for anything that turns on the websec stack: it changes app behaviour. */
export const BEHAVIOUR_CHANGE = { isPreferred: false, excludeFromFixAll: true } as const;
