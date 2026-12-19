/**
 * Scans open documents and publishes diagnostics.
 *
 *  - Only open documents are scanned here; the whole workspace only on command (workspaceScan.ts).
 *  - On open/save we scan at once; while typing we wait until the user pauses for
 *    500 ms (debounce), so even large files never slow down typing.
 *  - The findings of the last scan are kept per document *version*, so hovers and
 *    quick fixes never apply edits computed for an older version of the text.
 */
import * as vscode from "vscode";
import { scan, type Finding } from "@shieldlint/core";
import { toDiagnostic } from "./diagnostics.js";
import { scanOptionsFor } from "./settings.js";

export const LANGUAGES = ["javascript", "typescript", "javascriptreact", "typescriptreact"];
const SCHEMES = new Set(["file", "untitled", "vscode-vfs"]);
export const DEBOUNCE_MS = 500;
/** Generated bundles can be megabytes; they are not hand-written Express code. */
export const MAX_LENGTH = 2_000_000;

export interface ScanResult {
  version: number;
  findings: Finding[];
}

export function isScannable(doc: vscode.TextDocument): boolean {
  return (
    LANGUAGES.includes(doc.languageId) &&
    SCHEMES.has(doc.uri.scheme) &&
    !/[\\/]node_modules[\\/]/.test(doc.uri.path) &&
    doc.getText().length <= MAX_LENGTH
  );
}

export class Scanner implements vscode.Disposable {
  private readonly results = new Map<string, ScanResult>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  /** Fires after a document was (re)scanned or cleared. */
  readonly onDidScan = this.changed.event;

  constructor(private readonly collection: vscode.DiagnosticCollection) {}

  /** Findings of the last scan, only if they match the document's current version. */
  resultFor(doc: vscode.TextDocument): Finding[] | undefined {
    const r = this.results.get(doc.uri.toString());
    return r && r.version === doc.version ? r.findings : undefined;
  }

  scanNow(doc: vscode.TextDocument): void {
    this.cancel(doc.uri);
    if (!isScannable(doc)) {
      this.clear(doc.uri);
      return;
    }
    const findings = scan(doc.getText(), scanOptionsFor(doc.uri));
    this.results.set(doc.uri.toString(), { version: doc.version, findings });
    this.collection.set(doc.uri, findings.map(toDiagnostic));
    this.changed.fire(doc.uri);
  }

  /** Scan after the user stops typing for DEBOUNCE_MS. Each new keystroke restarts the timer. */
  scanSoon(doc: vscode.TextDocument): void {
    this.cancel(doc.uri);
    const key = doc.uri.toString();
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        if (!doc.isClosed) this.scanNow(doc);
      }, DEBOUNCE_MS),
    );
  }

  clear(uri: vscode.Uri): void {
    this.cancel(uri);
    this.results.delete(uri.toString());
    this.collection.delete(uri);
    this.changed.fire(uri);
  }

  private cancel(uri: vscode.Uri): void {
    const key = uri.toString();
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.changed.dispose();
  }
}
