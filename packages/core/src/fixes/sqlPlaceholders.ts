/**
 * Rewrites a SQL string that is glued together from values into one with placeholders:
 *   db.query("SELECT * FROM users WHERE email = '" + email + "'")
 *   db.query("SELECT * FROM users WHERE email = $1", [email])
 *
 * The file doesn't say which database it talks to, and PostgreSQL ($1) and MySQL (?) write
 * placeholders differently, so this gives one fix for each and the user picks.
 *
 * A wrong rewrite breaks a working query, so every doubt means "no fix": the rule then still
 * shows its example. A placeholder can only stand for a whole value, never for a table name, a
 * column name or a list.
 */
import type { NodePath, Scope } from "@babel/traverse";
import * as t from "@babel/types";
import { propertyName, type ScanContext } from "../context.js";
import type { FixChoice } from "../types.js";
import { BEHAVIOUR_CHANGE, insertArgAfter, replaceNode } from "./edits.js";

const DATABASES = [
  { label: "PostgreSQL ($1)", placeholder: (n: number) => `$${n}` },
  { label: "MySQL (?)", placeholder: () => "?" },
];

/** Libraries whose `query()` doesn't take an array of values as its second argument. */
const OTHER_API = /^(sequelize|sequelize-typescript|mssql|tedious|oracledb)\b/;

/** One piece of the string, left to right. `sep` is the source (` + `) before it. */
type Piece = { sep: string } & ({ text: string } | { value: t.Expression });

/** False for a value that may be a piece of SQL itself, or that was escaped by hand. */
type IsPlainValue = (value: t.Expression, scope: Scope, inQuotes: boolean) => boolean;

export function placeholderChoices(
  ctx: ScanContext,
  call: NodePath<t.CallExpression>,
  isPlainValue: IsPlainValue,
): FixChoice[] {
  const { callee, arguments: args } = call.node;
  const arg = args[0];
  if (!arg || !t.isMemberExpression(callee)) return [];
  const method = propertyName(callee);
  if (method !== "query" && method !== "execute") return [];
  if (/sequelize/i.test(ctx.text(callee.object))) return [];
  for (const { source } of ctx.module.imports.values()) if (OTHER_API.test(source)) return [];
  // A second argument may already be the values. Only an inline callback can't be.
  if (args.length > 2 || (args[1] && !t.isFunction(args[1]))) return [];

  const built = t.isIdentifier(arg)
    ? fromVariable(ctx, call, arg)
    : { node: arg, scope: call.scope };
  if (!built) return [];
  const { node, scope } = built;
  // A comment between the pieces would get lost.
  const inside = (c: { start?: number | null }): boolean =>
    (c.start ?? 0) >= (node.start ?? 0) && (c.start ?? 0) < (node.end ?? 0);
  if (ctx.ast.comments?.some(inside)) return [];
  const pieces = split(ctx, node);
  if (!pieces) return [];

  const firstQuote = /^[\s(]*(['"`])/.exec(ctx.text(node))?.[1];
  if (!firstQuote) return [];

  const choices: FixChoice[] = [];
  for (const { label, placeholder } of DATABASES) {
    const result = rewrite(ctx, pieces, firstQuote, placeholder, (v, inQuotes) =>
      isPlainValue(v, scope, inQuotes),
    );
    if (!result) return [];
    if (node !== arg && !result.sources.every((s) => sameAtCall(call.scope, scope, s))) return [];
    const values = insertArgAfter(ctx, arg, `[${result.values.join(", ")}]`);
    if (!values) return [];
    const sql = replaceNode(ctx, node, result.sql);
    choices.push({
      title: `Use a placeholder: ${label}`,
      label,
      edits: [sql, values],
      ...BEHAVIOUR_CHANGE,
    });
  }
  return choices;
}

/** `const sql = "..." + id; db.query(sql)`: the string is built once and used only here. */
function fromVariable(
  ctx: ScanContext,
  call: NodePath<t.CallExpression>,
  arg: t.Identifier,
): { node: t.Expression; scope: Scope } | null {
  const binding = call.scope.getBinding(arg.name);
  if (!binding?.constant || binding.references !== 1) return null;
  const { path } = binding;
  if (!path.isVariableDeclarator() || !t.isIdentifier(path.node.id) || !path.node.init) return null;
  if (path.getFunctionParent()?.node !== call.getFunctionParent()?.node) return null;
  return { node: path.node.init, scope: path.scope };
}

/** The value moves from the variable to the call: it must be a plain name meaning the same there. */
function sameAtCall(atCall: Scope, atVariable: Scope, source: string): boolean {
  const root = /^([\w$]+)[\w$.?![\]"']*$/.exec(source)?.[1];
  if (!root) return false;
  const binding = atVariable.getBinding(root);
  return binding?.constant === true && binding === atCall.getBinding(root);
}

/** Split `"a" + b + "c"` or `a${b}c` into text and values. Null when it isn't such a string. */
function split(ctx: ScanContext, node: t.Node): Piece[] | null {
  if (t.isStringLiteral(node)) return [{ sep: "", text: node.value }];
  if (t.isTemplateLiteral(node)) {
    const pieces: Piece[] = [];
    for (const [i, quasi] of node.quasis.entries()) {
      if (quasi.value.raw.includes("\\")) return null;
      pieces.push({ sep: "", text: quasi.value.cooked ?? "" });
      const value = node.expressions[i];
      if (value) {
        if (!t.isExpression(value)) return null;
        pieces.push({ sep: "", value });
      }
    }
    return pieces;
  }
  if (!t.isBinaryExpression(node, { operator: "+" })) return null;
  // The string must start with text: in `a + b + "x"` the first + may add numbers.
  const left = split(ctx, node.left);
  if (!left) return null;
  const sep = ctx.code.slice(node.left.end ?? 0, node.right.start ?? 0);
  if (!/^[\s()]*\+[\s()]*$/.test(sep)) return null;
  const right: Piece[] = split(ctx, node.right) ?? [{ sep: "", value: node.right }];
  const [first, ...rest] = right;
  return first ? [...left, { ...first, sep: sep.replace(/[()]/g, "") }, ...rest] : null;
}

function rewrite(
  ctx: ScanContext,
  pieces: Piece[],
  firstQuote: string,
  placeholder: (n: number) => string,
  isPlainValue: (value: t.Expression, inQuotes: boolean) => boolean,
): { sql: string; values: string[]; sources: string[] } | null {
  const all = pieces.map((p) => ("text" in p ? p.text : "")).join("\0");
  // Existing placeholders, comments, escapes and several statements are too easy to get wrong.
  if (/\?|\$\d|\$\$|--|\/\*|#|\\|;\s*[^\s;]/.test(all)) return null;

  // Strings the user wrote below each other stay below each other.
  const chunks = [{ sep: "", text: "" }];
  const values: string[] = [];
  const sources: string[] = [];
  let sql = "";
  /** Closing quote to take off the start of the next text. */
  let strip = "";

  for (const [i, piece] of pieces.entries()) {
    let chunk = chunks[chunks.length - 1]!;
    if ("text" in piece) {
      const text = piece.text.slice(strip.length);
      strip = "";
      const previous = pieces[i - 1];
      const separate = piece.sep && previous && ("text" in previous || piece.sep.includes("\n"));
      if (separate && text) chunks.push((chunk = { sep: piece.sep, text: "" }));
      chunk.text += text;
      sql += text;
      continue;
    }

    // What comes before and after this value? All text up to the next value counts.
    let after = "";
    let next = i + 1;
    for (let p = pieces[next]; p && "text" in p; p = pieces[++next]) after += p.text;
    const open = openQuote(sql);
    let source = ctx.text(piece.value);
    if (t.isSequenceExpression(piece.value)) return null;
    if (!isPlainValue(piece.value, open !== null)) return null;
    sources.push(source);

    if (open) {
      // Only '${x}' and '%${x}%' are whole values; the quotes and wildcards leave the SQL.
      const { quote, text: start } = open;
      if (quote === "`") return null; // a MySQL column or table name
      const end = after.slice(0, after.indexOf(quote));
      const following = pieces[i + 1];
      if (!after.includes(quote) || !/^%?$/.test(start) || !/^%?$/.test(end)) return null;
      if (!following || !("text" in following)) return null;
      if (!following.text.startsWith(end + quote)) return null;
      if (!chunk.text.endsWith(quote + start)) return null;
      strip = end + quote;
      after = after.slice(strip.length);
      chunk.text = chunk.text.slice(0, -(quote + start).length);
      sql = sql.slice(0, -(quote + start).length);
      if (start || end) source = `\`${start}\${${source}}${end}\``;
    }
    if (after === "" ? next < pieces.length : !/^[\s),;]/.test(after)) return null;
    if (!isValuePosition(sql, open !== null)) return null;

    values.push(source);
    const mark = placeholder(values.length);
    chunk.text += mark;
    sql += mark;
  }
  if (values.length === 0 || openQuote(sql)) return null;

  const quote = all.includes("\n") ? "`" : firstQuote;
  return { sql: chunks.map((c) => c.sep + quoted(c.text, quote)).join(""), values, sources };
}

/** The SQL string literal that is still open at the end of `sql`, with its text so far. */
function openQuote(sql: string): { quote: string; text: string } | null {
  let start = -1;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i]!;
    if (start < 0) {
      if (c === "'" || c === '"' || c === "`") start = i;
    } else if (c === sql[start]) {
      if (sql[i + 1] === c)
        i++; // a doubled quote is an escaped one
      else start = -1;
    }
  }
  return start < 0 ? null : { quote: sql[start]!, text: sql.slice(start + 1) };
}

/** Does a value follow here: `name = `, `LIKE `, `VALUES (1, `, `IN ('`? */
function isValuePosition(sql: string, inQuotes: boolean): boolean {
  // The character before the operator keeps out `data->>'key'`, which names a field.
  if (/[\w\s)"`](=|<>|!=|<=|>=|<|>)\s*$/.test(sql) || /\si?like\s+$/i.test(sql)) return true;
  if (!/[(,]\s*$/.test(sql)) return false;
  // Inside brackets: look at the word before the innermost open one.
  let outer = sql.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, "''");
  for (let before = ""; before !== outer;) {
    before = outer;
    outer = outer.replace(/\([^()]*\)/g, "");
  }
  const start = outer.slice(0, Math.max(outer.lastIndexOf("("), 0));
  if (/\bvalues[\s,]*$/i.test(start)) return true;
  // Without quotes, `IN (${ids})` is usually a whole list, which one placeholder can't hold.
  return inQuotes && /\bin\s*$/i.test(start);
}

/** Write text as a JavaScript string. It has no backslashes: `rewrite` gave up on those. */
function quoted(text: string, quote: string): string {
  if (quote === "`") return "`" + text.replace(/`|\$\{/g, "\\$&") + "`";
  const json = JSON.stringify(text);
  const single = "'" + json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'";
  if (quote === "'") return text.includes("'") && !text.includes('"') ? json : single;
  return text.includes('"') && !text.includes("'") ? single : json;
}
