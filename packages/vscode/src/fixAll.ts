/**
 * "Fix all auto-fixable ShieldLint issues": as a command, as the `source.fixAll.shieldlint`
 * code action, and on save when the user turned that on. Fixes that change how the app behaves
 * (adding the websec stack, a placeholder CORS list, moving a secret to .env) are never part of it.
 */
import * as vscode from "vscode";
import { diffEdits, fixAll } from "@shieldlint/core";
import { toVsRange } from "./diagnostics.js";
import { isScannable } from "./scanner.js";
import { fixAllOnSave, scanOptionsFor } from "./settings.js";

/** Edits for the document's current text; they touch only the lines that change. */
export function fixAllEdits(doc: vscode.TextDocument): vscode.TextEdit[] {
  if (!isScannable(doc)) return [];
  // VS Code normalises line endings when it applies edits, so compare with "\n" only.
  const before = doc.getText().replace(/\r\n/g, "\n");
  const { code } = fixAll(before, scanOptionsFor(doc.uri));
  return diffEdits(before, code).map((e) => vscode.TextEdit.replace(toVsRange(e.range), e.newText));
}

/** The `ShieldLint: Fix All` command, for the active editor. */
export async function fixAllInActiveEditor(): Promise<void> {
  const doc = vscode.window.activeTextEditor?.document;
  if (!doc || !isScannable(doc)) {
    void vscode.window.showInformationMessage("ShieldLint: open a JavaScript or TypeScript file.");
    return;
  }
  const edits = fixAllEdits(doc);
  if (edits.length === 0) {
    vscode.window.setStatusBarMessage("ShieldLint: nothing to fix automatically", 4000);
    return;
  }
  const edit = new vscode.WorkspaceEdit();
  edit.set(doc.uri, edits);
  await vscode.workspace.applyEdit(edit);
}

/**
 * Only for saves the user asked for (Ctrl+S). With auto-save, the code would otherwise change
 * under the cursor while the user is still typing.
 */
export function onWillSave(e: vscode.TextDocumentWillSaveEvent): void {
  if (e.reason !== vscode.TextDocumentSaveReason.Manual) return;
  if (!isScannable(e.document) || !fixAllOnSave(e.document.uri)) return;
  e.waitUntil(Promise.resolve(fixAllEdits(e.document)));
}
