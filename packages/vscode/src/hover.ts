/** Hovering over a ShieldLint squiggle shows the rule's full explanation and an example fix. */
import * as vscode from "vscode";
import type { Finding } from "@shieldlint/core";
import { toVsRange } from "./diagnostics.js";
import type { Scanner } from "./scanner.js";

export function hoverMarkdown(f: Finding): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  // Explanations come from our own rules, but keep hovers inert anyway: no command links, no HTML.
  md.isTrusted = false;
  md.supportHtml = false;
  md.appendMarkdown(`**ShieldLint ${f.ruleId}** · ${f.severity}\n\n`);
  md.appendMarkdown(`${f.message}\n\n---\n\n`);
  md.appendMarkdown(f.explanation.replace(/^### .*\n+/, ""));
  if (f.suggestion) {
    md.appendMarkdown("\n\n**Suggested fix:**\n");
    md.appendCodeblock(f.suggestion, "javascript");
  }
  for (const fix of [...(f.fix ? [f.fix] : []), ...(f.choices ?? [])])
    md.appendMarkdown(`\n\n$(lightbulb) Quick Fix available: _${fix.title}_`);
  md.appendMarkdown(`\n\n[Rule documentation](${f.docsUrl})`);
  return md;
}

export class ShieldLintHover implements vscode.HoverProvider {
  constructor(private readonly scanner: Scanner) {}

  provideHover(doc: vscode.TextDocument, pos: vscode.Position): vscode.Hover | undefined {
    const hits = (this.scanner.resultFor(doc) ?? []).filter((f) =>
      toVsRange(f.range).contains(pos),
    );
    if (hits.length === 0) return undefined;
    const range = hits.map((f) => toVsRange(f.range)).reduce((a, b) => a.union(b));
    return new vscode.Hover(hits.map(hoverMarkdown), range);
  }
}
