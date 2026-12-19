import * as path from "node:path";
import * as vscode from "vscode";

export const FIXTURES = path.resolve(__dirname, "../../../test-fixtures");

export async function waitFor<T>(
  fn: () => T | undefined,
  what: string,
  timeoutMs = 10_000,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export const shieldlint = (uri: vscode.Uri): vscode.Diagnostic[] =>
  vscode.languages.getDiagnostics(uri).filter((d) => d.source === "ShieldLint");

export const ruleOf = (d: vscode.Diagnostic): string =>
  String(typeof d.code === "object" ? d.code.value : d.code);

/**
 * Ask VS Code for the code actions at a range. VS Code cancels such requests while the editor
 * is still settling (e.g. just after another editor closed), so retry a cancelled request.
 */
export async function codeActions(
  uri: vscode.Uri,
  range: vscode.Range,
  kind: vscode.CodeActionKind,
): Promise<vscode.CodeAction[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await vscode.commands.executeCommand<vscode.CodeAction[]>(
        "vscode.executeCodeActionProvider",
        uri,
        range,
        kind.value,
      );
    } catch (err) {
      if (attempt >= 5 || !String(err).includes("Canceled")) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

/** Open a fixture by name, or any file by absolute path. */
export async function open(name: string): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument(path.resolve(FIXTURES, name));
  return vscode.window.showTextDocument(doc);
}
