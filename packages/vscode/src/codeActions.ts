/**
 * The lightbulb. VS Code gives us the diagnostics under the cursor; we match each one back to
 * the finding it came from and offer:
 *   - the finding's own fix. Fixes that change app behaviour (turning on the websec stack) are
 *     not marked "preferred", so they are never applied by a single keyboard shortcut;
 *   - its choices, when only the user knows which fix fits (the kind of database);
 *   - "Disable SLxxx for this line";
 *   - "Fix all auto-fixable ShieldLint issues".
 * It also provides `source.fixAll.shieldlint` for `editor.codeActionsOnSave`.
 */
import * as vscode from "vscode";
import { suppressLineEdit, type Finding } from "@shieldlint/core";
import { sameProblem, toWorkspaceEdit } from "./diagnostics.js";
import { fixAllEdits } from "./fixAll.js";
import type { Scanner } from "./scanner.js";

export const FIX_ALL_KIND = vscode.CodeActionKind.SourceFixAll.append("shieldlint");
export const FIX_ALL_TITLE = "Fix all auto-fixable ShieldLint issues";

export class ShieldLintCodeActions implements vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix, FIX_ALL_KIND];

  constructor(private readonly scanner: Scanner) {}

  provideCodeActions(
    doc: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    // Fix All scans the current text itself, so it doesn't depend on the last scan. It is only
    // worked out when somebody asks for that kind (on save, or the Source Action menu).
    const { only } = context;
    const wantsQuickFix = !only || only.intersects(vscode.CodeActionKind.QuickFix);
    return [
      ...(only?.contains(FIX_ALL_KIND) ? this.fixAllAction(doc) : []),
      ...(wantsQuickFix ? this.quickFixes(doc, context.diagnostics) : []),
    ];
  }

  private quickFixes(
    doc: vscode.TextDocument,
    diagnostics: readonly vscode.Diagnostic[],
  ): vscode.CodeAction[] {
    // Findings for an older version of the text would produce wrong edits: offer nothing
    // until the debounced re-scan has caught up.
    const findings = this.scanner.resultFor(doc);
    if (!findings) return [];

    const fixes: vscode.CodeAction[] = [];
    const disables = new Map<string, vscode.CodeAction>();
    for (const diagnostic of diagnostics) {
      const finding = findings.find((f) => sameProblem(diagnostic, f));
      if (!finding) continue;
      for (const fix of [...(finding.fix ? [finding.fix] : []), ...(finding.choices ?? [])]) {
        const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix);
        action.edit = toWorkspaceEdit(doc.uri, fix.edits);
        action.diagnostics = [diagnostic];
        action.isPreferred = fix.isPreferred !== false;
        fixes.push(action);
      }
      // Two findings of one rule on one line need only one "Disable" entry.
      const key = `${finding.ruleId}:${finding.range.start.line}`;
      if (disables.has(key)) continue;
      const disable = disableAction(doc, finding, diagnostic);
      if (disable) disables.set(key, disable);
    }

    const actions = [...fixes, ...disables.values()];
    const bulk = findings.filter((f) => f.fix && !f.fix.excludeFromFixAll).length;
    if (actions.length > 0 && bulk > 1) {
      const all = new vscode.CodeAction(FIX_ALL_TITLE, vscode.CodeActionKind.QuickFix);
      all.command = { title: FIX_ALL_TITLE, command: "shieldlint.fixAll" };
      actions.push(all);
    }
    return actions;
  }

  private fixAllAction(doc: vscode.TextDocument): vscode.CodeAction[] {
    const edits = fixAllEdits(doc);
    if (edits.length === 0) return [];
    const action = new vscode.CodeAction(FIX_ALL_TITLE, FIX_ALL_KIND);
    action.edit = new vscode.WorkspaceEdit();
    action.edit.set(doc.uri, edits);
    return [action];
  }
}

function disableAction(
  doc: vscode.TextDocument,
  finding: Finding,
  diagnostic: vscode.Diagnostic,
): vscode.CodeAction | null {
  const { line } = finding.range.start;
  const edit = suppressLineEdit(doc.getText(), line, finding.ruleId, doc.fileName);
  if (!edit) return null; // the line starts inside a template literal: no comment can go there
  const action = new vscode.CodeAction(
    `Disable ${finding.ruleId} for this line`,
    vscode.CodeActionKind.QuickFix,
  );
  action.edit = toWorkspaceEdit(doc.uri, [edit]);
  action.diagnostics = [diagnostic];
  return action;
}
