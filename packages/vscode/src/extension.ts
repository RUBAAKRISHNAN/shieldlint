/**
 * ShieldLint for VS Code: a thin layer over @shieldlint/core.
 * Everything runs locally in the extension host: no network, no telemetry, code never leaves
 * the machine.
 */
import * as vscode from "vscode";
import { ShieldLintCodeActions } from "./codeActions.js";
import { SOURCE } from "./diagnostics.js";
import { fixAllInActiveEditor, onWillSave } from "./fixAll.js";
import { ShieldLintHover } from "./hover.js";
import { installWebsecKit } from "./installWebsecKit.js";
import { OPEN_FINDING, ReportPanel } from "./report.js";
import { LANGUAGES, Scanner } from "./scanner.js";
import { SECTION } from "./settings.js";
import { ShieldLintStatus } from "./statusBar.js";
import { describeSummary, WorkspaceScanner } from "./workspaceScan.js";

/** Returned from activate() so integration tests can inspect state. */
export interface ShieldLintApi {
  scanner: Scanner;
  status: ShieldLintStatus;
  workspace: WorkspaceScanner;
}

export function activate(context: vscode.ExtensionContext): ShieldLintApi {
  const collection = vscode.languages.createDiagnosticCollection("shieldlint");
  const scanner = new Scanner(collection);
  const status = new ShieldLintStatus(scanner);
  const workspace = new WorkspaceScanner();
  const report = new ReportPanel(workspace);
  const selector: vscode.DocumentSelector = LANGUAGES.map((language) => ({ language }));

  context.subscriptions.push(
    collection,
    scanner,
    status,
    workspace,
    report,
    scanner.onDidScan(() => status.update()),
    vscode.window.onDidChangeActiveTextEditor(() => status.update()),

    vscode.workspace.onDidOpenTextDocument((doc) => {
      scanner.scanNow(doc);
      workspace.onOpened(doc);
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.contentChanges.length > 0) scanner.scanSoon(e.document);
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => scanner.scanNow(doc)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      scanner.clear(doc.uri);
      void workspace.onClosed(doc);
    }),
    vscode.workspace.onDidDeleteFiles((e) => workspace.onDeleted(e.files)),
    vscode.workspace.onWillSaveTextDocument(onWillSave),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration(SECTION)) return;
      for (const doc of vscode.workspace.textDocuments) scanner.scanNow(doc);
      // Closed files still show findings made with the old settings.
      if (workspace.last) void workspace.scan().then(() => report.refresh());
    }),

    vscode.languages.registerHoverProvider(selector, new ShieldLintHover(scanner)),
    vscode.languages.registerCodeActionsProvider(selector, new ShieldLintCodeActions(scanner), {
      providedCodeActionKinds: ShieldLintCodeActions.kinds,
    }),

    vscode.commands.registerCommand("shieldlint.fixAll", fixAllInActiveEditor),
    vscode.commands.registerCommand("shieldlint.scanWorkspace", async () => {
      const summary = await workspace.scan();
      report.refresh();
      // Not awaited: the command is done when the scan is, not when the message is closed.
      void vscode.window
        .showInformationMessage(`ShieldLint: ${describeSummary(summary)}`, "Show Report")
        .then((choice) => (choice ? report.show() : undefined));
      return summary;
    }),
    vscode.commands.registerCommand("shieldlint.showReport", () => report.show()),
    // Called without arguments, so whatever runs the command can't influence the confirmation.
    vscode.commands.registerCommand("shieldlint.installWebsecKit", () => installWebsecKit()),
    vscode.commands.registerCommand(OPEN_FINDING, (uri, line, column) =>
      report.openFinding(uri, line, column),
    ),
  );

  // Documents that were already open before the extension activated.
  for (const doc of vscode.workspace.textDocuments) scanner.scanNow(doc);
  status.update();
  console.log(`${SOURCE} activated`);
  return { scanner, status, workspace };
}

export function deactivate(): void {
  // Everything is disposed through context.subscriptions.
}
