/**
 * Converting core findings to VS Code types. Core positions are 0-based, like VS Code's,
 * so the conversion is direct.
 */
import * as vscode from "vscode";
import type { Finding, Range, Severity, TextEdit } from "@shieldlint/core";

export const SOURCE = "ShieldLint";

export function toVsRange(r: Range): vscode.Range {
  return new vscode.Range(r.start.line, r.start.column, r.end.line, r.end.column);
}

const SEVERITY: Record<Severity, vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
};

export function toDiagnostic(f: Finding): vscode.Diagnostic {
  const d = new vscode.Diagnostic(toVsRange(f.range), f.message, SEVERITY[f.severity]);
  d.source = SOURCE;
  // The rule id in the Problems panel is a link to the rule's docs page.
  d.code = { value: f.ruleId, target: vscode.Uri.parse(f.docsUrl) };
  return d;
}

/** Do a diagnostic (as VS Code hands it back to us) and a finding describe the same problem? */
export function sameProblem(d: vscode.Diagnostic, f: Finding): boolean {
  const code = typeof d.code === "object" ? d.code.value : d.code;
  return d.source === SOURCE && code === f.ruleId && d.range.isEqual(toVsRange(f.range));
}

export function toWorkspaceEdit(uri: vscode.Uri, edits: TextEdit[]): vscode.WorkspaceEdit {
  const we = new vscode.WorkspaceEdit();
  for (const e of edits) we.replace(uri, toVsRange(e.range), e.newText);
  return we;
}
