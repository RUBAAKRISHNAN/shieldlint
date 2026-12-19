/**
 * `ShieldLint: Scan Workspace`: scan every JavaScript and TypeScript file, except in
 * node_modules and in the output folders dist and build.
 *
 * Open documents already have live diagnostics from the Scanner. This class keeps the findings of
 * files that are *not* open in a second diagnostic collection and hands a file over when it is
 * opened or closed, so a problem is never listed twice.
 */
import * as vscode from "vscode";
import { scan, type Finding } from "@shieldlint/core";
import { toDiagnostic } from "./diagnostics.js";
import { isScannable, MAX_LENGTH } from "./scanner.js";
import { scanOptionsFor } from "./settings.js";

const INCLUDE = "**/*.{js,mjs,cjs,jsx,ts,tsx}";
const EXCLUDE = "**/{node_modules,dist,build}/**";

export interface FileFindings {
  uri: vscode.Uri;
  findings: Finding[];
}

export interface WorkspaceSummary {
  scanned: number;
  /** Files that could not be read or are too large to be hand-written code. */
  skipped: number;
  cancelled: boolean;
  /** Only files that have findings, sorted by path. */
  files: FileFindings[];
}

export class WorkspaceScanner implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection("shieldlint-workspace");
  private running: Promise<WorkspaceSummary> | undefined;
  private readonly covered = new Set<string>();
  private summary: WorkspaceSummary | undefined;

  /** Result of the last workspace scan, if there was one. */
  get last(): WorkspaceSummary | undefined {
    return this.summary;
  }

  /** Scan with a progress notification. A second call while scanning joins the first. */
  scan(): Promise<WorkspaceSummary> {
    this.running ??= Promise.resolve(
      vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "ShieldLint: scanning workspace",
          cancellable: true,
        },
        (progress, token) => this.run(progress, token),
      ),
    ).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async run(
    progress: vscode.Progress<{ message?: string; increment?: number }>,
    token: vscode.CancellationToken,
  ): Promise<WorkspaceSummary> {
    const uris = (await vscode.workspace.findFiles(INCLUDE, EXCLUDE, undefined, token)).filter(
      (u) => !/(\.d\.ts|\.min\.[cm]?js)$/.test(u.path),
    );
    uris.sort((a, b) => (a.path < b.path ? -1 : 1));

    const summary: WorkspaceSummary = { scanned: 0, skipped: 0, cancelled: false, files: [] };
    this.collection.clear();
    this.covered.clear();
    for (const [i, uri] of uris.entries()) {
      if (token.isCancellationRequested) break;
      progress.report({ message: `${i + 1} of ${uris.length}`, increment: 100 / uris.length });
      // One file at a time: awaiting the read gives typing and other extensions a turn.
      const findings = await this.scanFile(uri);
      if (findings === null) {
        summary.skipped++;
        continue;
      }
      summary.scanned++;
      if (findings.length > 0) summary.files.push({ uri, findings });
    }
    summary.cancelled = token.isCancellationRequested;
    this.summary = summary;
    return summary;
  }

  /** Scan one file and publish its diagnostics if it isn't open. Null: unreadable or too large. */
  private async scanFile(uri: vscode.Uri): Promise<Finding[] | null> {
    let code = openDocument(uri)?.getText();
    if (code === undefined) {
      try {
        const { size } = await vscode.workspace.fs.stat(uri);
        if (size > MAX_LENGTH) return null;
        code = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
      } catch {
        return null;
      }
    }
    if (code.length > MAX_LENGTH) return null;
    const findings = scan(code, scanOptionsFor(uri));
    this.covered.add(uri.toString());
    // Ask again: the file may have been opened while we were reading it.
    if (openDocument(uri)) this.collection.delete(uri);
    else this.collection.set(uri, findings.map(toDiagnostic));
    return findings;
  }

  /** The Scanner now shows live diagnostics for this file. */
  onOpened(doc: vscode.TextDocument): void {
    this.collection.delete(doc.uri);
  }

  /** The live diagnostics are gone: show the findings of the saved file again. */
  async onClosed(doc: vscode.TextDocument): Promise<void> {
    if (this.covered.has(doc.uri.toString())) await this.scanFile(doc.uri);
  }

  /** Files or whole folders were deleted in VS Code. */
  onDeleted(uris: readonly vscode.Uri[]): void {
    for (const key of this.covered) {
      if (!uris.some((u) => key === u.toString() || key.startsWith(`${u.toString()}/`))) continue;
      this.covered.delete(key);
      this.collection.delete(vscode.Uri.parse(key));
    }
  }

  dispose(): void {
    this.collection.dispose();
  }
}

function openDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  const key = uri.toString();
  return vscode.workspace.textDocuments.find(
    (d) => !d.isClosed && d.uri.toString() === key && isScannable(d),
  );
}

export function describeSummary(s: WorkspaceSummary): string {
  const issues = s.files.reduce((n, f) => n + f.findings.length, 0);
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
  return (
    `${plural(issues, "issue")} in ${plural(s.files.length, "file")} ` +
    `(${plural(s.scanned, "file")} scanned` +
    (s.skipped > 0 ? `, ${s.skipped} skipped` : "") +
    `)${s.cancelled ? ". The scan was cancelled, so this is not complete." : ""}`
  );
}
