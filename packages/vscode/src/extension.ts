/**
 * ShieldLint for VS Code: a thin layer over @shieldlint/core.
 * Everything runs locally in the extension host: no network, no telemetry, code never leaves
 * the machine.
 */
import * as vscode from "vscode";
import { ShieldLintCodeActions } from "./codeActions.js";
import { SOURCE } from "./diagnostics.js";
import { ShieldLintHover } from "./hover.js";
import { LANGUAGES, Scanner } from "./scanner.js";
import { ShieldLintStatus } from "./statusBar.js";

/** Returned from activate() so integration tests can inspect state. */
export interface ShieldLintApi {
  scanner: Scanner;
  status: ShieldLintStatus;
}

export function activate(context: vscode.ExtensionContext): ShieldLintApi {
  const collection = vscode.languages.createDiagnosticCollection("shieldlint");
  const scanner = new Scanner(collection);
  const status = new ShieldLintStatus(scanner);
  const selector: vscode.DocumentSelector = LANGUAGES.map((language) => ({ language }));

  context.subscriptions.push(
    collection,
    scanner,
    status,
    scanner.onDidScan(() => status.update()),
    vscode.window.onDidChangeActiveTextEditor(() => status.update()),

    vscode.workspace.onDidOpenTextDocument((doc) => scanner.scanNow(doc)),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.contentChanges.length > 0) scanner.scanSoon(e.document);
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => scanner.scanNow(doc)),
    vscode.workspace.onDidCloseTextDocument((doc) => scanner.clear(doc.uri)),

    vscode.languages.registerHoverProvider(selector, new ShieldLintHover(scanner)),
    vscode.languages.registerCodeActionsProvider(selector, new ShieldLintCodeActions(scanner), {
      providedCodeActionKinds: ShieldLintCodeActions.kinds,
    }),
  );

  // Documents that were already open before the extension activated.
  for (const doc of vscode.workspace.textDocuments) scanner.scanNow(doc);
  status.update();
  console.log(`${SOURCE} activated`);
  return { scanner, status };
}

export function deactivate(): void {
  // Everything is disposed through context.subscriptions.
}
