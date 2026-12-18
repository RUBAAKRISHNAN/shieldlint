/** Status bar item: a shield and the number of ShieldLint issues in the active file. */
import * as vscode from "vscode";
import { isScannable, type Scanner } from "./scanner.js";

export class ShieldLintStatus implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(
    "shieldlint.status",
    vscode.StatusBarAlignment.Right,
    100,
  );

  constructor(private readonly scanner: Scanner) {
    this.item.name = "ShieldLint";
    this.item.command = "workbench.actions.view.problems";
  }

  /** Current text, exposed for tests. */
  get text(): string {
    return this.item.text;
  }

  update(): void {
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc || !isScannable(doc)) {
      this.item.hide();
      return;
    }
    const findings = this.scanner.resultFor(doc) ?? [];
    const errors = findings.filter((f) => f.severity === "error").length;
    const n = findings.length;
    this.item.text = n === 0 ? "$(shield) 0" : `$(shield) ${n}`;
    this.item.tooltip =
      n === 0
        ? "ShieldLint: no security issues found in this file"
        : `ShieldLint: ${n} security issue${n === 1 ? "" : "s"} in this file (${errors} error${errors === 1 ? "" : "s"}). Click to open Problems.`;
    this.item.backgroundColor =
      errors > 0 ? new vscode.ThemeColor("statusBarItem.errorBackground") : undefined;
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}
