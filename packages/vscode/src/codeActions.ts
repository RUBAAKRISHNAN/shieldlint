/**
 * Quick Fixes (the lightbulb). VS Code gives us the diagnostics under the cursor; we match
 * each one back to the finding it came from and turn that finding's text edits into a
 * WorkspaceEdit. Fixes that change app behaviour (turning on the websec stack) are offered
 * but not marked "preferred", so they are never applied by a single keyboard shortcut.
 */
import * as vscode from "vscode";
import { sameProblem, toWorkspaceEdit } from "./diagnostics.js";
import type { Scanner } from "./scanner.js";

export class ShieldLintCodeActions implements vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix];

  constructor(private readonly scanner: Scanner) {}

  provideCodeActions(
    doc: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    // Findings for an older version of the text would produce wrong edits: offer nothing
    // until the debounced re-scan has caught up.
    const findings = this.scanner.resultFor(doc);
    if (!findings) return [];

    const actions: vscode.CodeAction[] = [];
    for (const diagnostic of context.diagnostics) {
      const finding = findings.find((f) => sameProblem(diagnostic, f));
      if (!finding?.fix) continue;
      const action = new vscode.CodeAction(finding.fix.title, vscode.CodeActionKind.QuickFix);
      action.edit = toWorkspaceEdit(doc.uri, finding.fix.edits);
      action.diagnostics = [diagnostic];
      action.isPreferred = finding.fix.isPreferred !== false;
      actions.push(action);
    }
    return actions;
  }
}
