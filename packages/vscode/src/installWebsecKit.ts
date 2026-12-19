/**
 * `ShieldLint: Install websec-kit`: runs `npm i websec-kit` in a visible terminal, only after the
 * user confirmed it. Installing a package changes the project and runs npm, so nothing happens
 * without that click, and never in a workspace the user has not trusted.
 */
import * as vscode from "vscode";

export const INSTALL_COMMAND = "npm i websec-kit";
const INSTALL = "Install";

/** The parts of `vscode.window` used here; tests pass a fake, because dialogs can't be clicked. */
export type InstallUi = Pick<
  typeof vscode.window,
  "showWarningMessage" | "showWorkspaceFolderPick" | "createTerminal"
>;

export async function installWebsecKit(
  ui: InstallUi = vscode.window,
  folders = vscode.workspace.workspaceFolders ?? [],
  trusted = vscode.workspace.isTrusted,
): Promise<void> {
  if (!trusted) {
    void ui.showWarningMessage("ShieldLint: trust this workspace before installing packages.");
    return;
  }
  if (folders.length === 0) {
    void ui.showWarningMessage("ShieldLint: open your project folder first.");
    return;
  }
  const folder =
    folders.length === 1
      ? folders[0]
      : await ui.showWorkspaceFolderPick({ placeHolder: "Install websec-kit in which folder?" });
  if (!folder) return;

  const answer = await ui.showWarningMessage(
    "Install websec-kit?",
    {
      modal: true,
      detail: `This runs "${INSTALL_COMMAND}" in a terminal in:\n${folder.uri.fsPath}\n\nIt downloads the package from npm and updates package.json.`,
    },
    INSTALL,
  );
  if (answer !== INSTALL) return;
  const terminal = ui.createTerminal({ name: "ShieldLint", cwd: folder.uri });
  terminal.show();
  terminal.sendText(INSTALL_COMMAND);
}
