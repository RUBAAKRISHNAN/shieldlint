/**
 * `ShieldLint: Show Report`: a webview that sums up the last workspace scan.
 *
 * The page shows text from the user's code base (file names, variable names in messages), so it
 * is locked down: everything is escaped, scripts are off, the Content-Security-Policy blocks all
 * loading, and the only links that work are ones that run our own `shieldlint.openFinding`.
 */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { listRules, type Severity } from "@shieldlint/core";
import { describeSummary, type WorkspaceScanner, type WorkspaceSummary } from "./workspaceScan.js";

export const OPEN_FINDING = "shieldlint.openFinding";
/** Keeps the page quick for very large code bases; the Problems panel still lists everything. */
const MAX_ROWS = 1000;
const SEVERITIES: Severity[] = ["error", "warning", "info"];

export class ReportPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;

  constructor(private readonly workspace: WorkspaceScanner) {}

  async show(): Promise<void> {
    const summary = this.workspace.last ?? (await this.workspace.scan());
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        "shieldlint.report",
        "ShieldLint Report",
        vscode.ViewColumn.Active,
        { enableScripts: false, enableCommandUris: [OPEN_FINDING], localResourceRoots: [] },
      );
      this.panel.onDidDispose(() => (this.panel = undefined));
    }
    this.panel.webview.html = reportHtml(summary);
    this.panel.reveal();
  }

  /** Show a newer scan in a report that is already open. */
  refresh(): void {
    if (this.panel && this.workspace.last)
      this.panel.webview.html = reportHtml(this.workspace.last);
  }

  /** Runs when a finding in the report is clicked. Only opens files that the report lists. */
  async openFinding(uri: unknown, line: unknown, column: unknown): Promise<void> {
    const file = this.workspace.last?.files.find((f) => f.uri.toString() === uri);
    if (!file || typeof line !== "number" || typeof column !== "number") return;
    const pos = new vscode.Position(Math.max(0, line), Math.max(0, column));
    await vscode.window.showTextDocument(file.uri, { selection: new vscode.Range(pos, pos) });
  }

  dispose(): void {
    this.panel?.dispose();
  }
}

export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

export function reportHtml(summary: WorkspaceSummary): string {
  const nonce = randomBytes(16).toString("base64");
  const all = summary.files.flatMap((f) => f.findings);
  const count = (s: Severity): number => all.filter((f) => f.severity === s).length;

  const tiles = SEVERITIES.map(
    (s) => `<li class="${s}"><strong>${count(s)}</strong> ${s === "info" ? s : `${s}s`}</li>`,
  ).join("");

  const ruleRows = listRules()
    .map((r) => ({ rule: r, n: all.filter((f) => f.ruleId === r.id).length }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n)
    .map(
      ({ rule, n }) =>
        `<tr><td>${rule.id}</td><td>${escapeHtml(rule.description)}</td><td class="n">${n}</td></tr>`,
    )
    .join("");

  let rows = 0;
  const files = summary.files
    .map((file) => {
      const shown = file.findings.slice(0, Math.max(0, MAX_ROWS - rows));
      rows += shown.length;
      if (shown.length === 0) return "";
      const items = shown.map((f) => {
        const { line, column } = f.range.start;
        const args = encodeURIComponent(JSON.stringify([file.uri.toString(), line, column]));
        return (
          `<li><span class="${f.severity}">${f.severity}</span> ` +
          `<a href="${escapeHtml(`command:${OPEN_FINDING}?${args}`)}">line ${line + 1}</a> ` +
          `<b>${f.ruleId}</b> ${escapeHtml(f.message)}</li>`
        );
      });
      const name = escapeHtml(vscode.workspace.asRelativePath(file.uri));
      return `<h3>${name} <small>(${file.findings.length})</small></h3><ul>${items.join("")}</ul>`;
    })
    .join("");
  const hidden = all.length - rows;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'">
<title>ShieldLint Report</title>
<style nonce="${nonce}">
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 1.5rem 2rem; line-height: 1.5; }
  ul { list-style: none; padding: 0; }
  .tiles { display: flex; flex-wrap: wrap; gap: 2rem; }
  .tiles strong { font-size: 1.6rem; }
  .error { color: var(--vscode-editorError-foreground); }
  .warning { color: var(--vscode-editorWarning-foreground); }
  .info { color: var(--vscode-editorInfo-foreground); }
  h3 { margin: 1.5rem 0 .25rem; overflow-wrap: anywhere; }
  li { margin: .2rem 0; }
  a { color: var(--vscode-textLink-foreground); }
  table { border-collapse: collapse; }
  th, td { text-align: left; padding: .25rem 1rem .25rem 0; border-bottom: 1px solid var(--vscode-panel-border); }
  .n { text-align: right; }
</style>
</head>
<body>
<h1>ShieldLint Report</h1>
<p>${escapeHtml(describeSummary(summary))}</p>
${
  all.length === 0
    ? "<p>No security issues found.</p>"
    : `<ul class="tiles">${tiles}</ul>
<h2>By rule</h2>
<table><tr><th>Rule</th><th>What it checks</th><th class="n">Issues</th></tr>${ruleRows}</table>
<h2>By file</h2>
${files}${hidden > 0 ? `<p>${hidden} more not shown here: see the Problems panel.</p>` : ""}`
}
<p>This is a snapshot. Run “ShieldLint: Scan Workspace” to update it.</p>
</body>
</html>`;
}
