/**
 * Suppression comments:
 *
 *   // shieldlint-disable-next-line SL003          one rule, next line only
 *   // shieldlint-disable-next-line SL003, SL004   several rules
 *   // shieldlint-disable-next-line                every rule
 *   /* shieldlint-disable SL014 *\/                from here to the end of the file
 *
 * Anything after " -- " is a free-text reason: `... SL014 -- prices are public`.
 */
import * as t from "@babel/types";
import { offsetAt } from "./fixes/apply.js";
import { parseCode } from "./parser.js";
import type { Finding, TextEdit } from "./types.js";

const DIRECTIVE = /^[\s*]*shieldlint-(disable-next-line|disable)(?![\w-])([^]*)$/;

interface Directive {
  kind: "next-line" | "file";
  /** Rule ids; null = all rules. */
  rules: Set<string> | null;
  /** 0-based line the comment ends on. */
  line: number;
}

function parseDirective(comment: t.Comment): Directive | null {
  const m = DIRECTIVE.exec(comment.value);
  if (!m) return null;
  const ids = (m[2] ?? "").split(/\s--\s/)[0]?.match(/\bSL\d{3}\b/gi) ?? [];
  return {
    kind: m[1] === "disable" ? "file" : "next-line",
    rules: ids.length > 0 ? new Set(ids.map((id) => id.toUpperCase())) : null,
    line: (comment.loc?.end.line ?? 1) - 1,
  };
}

/** Remove the findings that a comment in the file switches off. */
export function applySuppressions(
  findings: Finding[],
  comments: readonly t.Comment[] | null | undefined,
): Finding[] {
  const directives = (comments ?? []).map(parseDirective).filter((d) => d !== null);
  if (directives.length === 0) return findings;
  return findings.filter((f) => {
    const line = f.range.start.line;
    return !directives.some(
      (d) =>
        (d.rules === null || d.rules.has(f.ruleId)) &&
        (d.kind === "file" ? line >= d.line : line === d.line + 1),
    );
  });
}

/**
 * The edit behind "Disable SLxxx for this line": add a comment above the line, or add the rule
 * to a disable-next-line comment that is already there. Null when no comment can go there.
 */
export function suppressLineEdit(
  code: string,
  line: number,
  ruleId: string,
  filename?: string,
): TextEdit | null {
  if (startsInsideText(code, line, filename)) return null;
  const lines = code.split("\n").map((l) => l.replace(/\r$/, ""));
  const above = line > 0 ? (lines[line - 1] ?? "") : "";
  const existing = /^\s*\/\/\s*shieldlint-disable-next-line\s+SL\d{3}(\s*,\s*SL\d{3})*/i.exec(
    above,
  );
  if (existing) {
    const pos = { line: line - 1, column: existing[0].length };
    return { range: { start: pos, end: pos }, newText: `, ${ruleId}` };
  }
  const indent = /^\s*/.exec(lines[line] ?? "")?.[0] ?? "";
  const pos = { line, column: 0 };
  return {
    range: { start: pos, end: pos },
    newText: `${indent}// shieldlint-disable-next-line ${ruleId}\n`,
  };
}

/**
 * Does the line begin inside a multi-line template literal or JSX text? A "comment" there would
 * not be a comment: it would become part of the string (for example of an SQL query).
 */
function startsInsideText(code: string, line: number, filename?: string): boolean {
  const parsed = parseCode(code, filename);
  if (!parsed) return true;
  const at = offsetAt(code, { line, column: 0 });
  let inside = false;
  t.traverseFast(parsed.ast, (node) => {
    if (!t.isTemplateElement(node) && !t.isJSXText(node)) return;
    if ((node.start ?? 0) < at && at <= (node.end ?? 0)) inside = true;
  });
  return inside;
}
