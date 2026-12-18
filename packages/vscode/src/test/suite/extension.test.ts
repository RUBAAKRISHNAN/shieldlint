import * as assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";
import type { ShieldLintApi } from "../../extension.js";

const FIXTURES = path.resolve(__dirname, "../../../test-fixtures");

async function waitFor<T>(fn: () => T | undefined, what: string, timeoutMs = 10_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const shieldlint = (uri: vscode.Uri): vscode.Diagnostic[] =>
  vscode.languages.getDiagnostics(uri).filter((d) => d.source === "ShieldLint");
const ruleOf = (d: vscode.Diagnostic): string =>
  String(typeof d.code === "object" ? d.code.value : d.code);

/**
 * Ask VS Code for the Quick Fixes at a range. VS Code cancels such requests while the editor
 * is still settling (e.g. just after another editor closed), so retry a cancelled request.
 */
async function quickFixes(uri: vscode.Uri, range: vscode.Range): Promise<vscode.CodeAction[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await vscode.commands.executeCommand<vscode.CodeAction[]>(
        "vscode.executeCodeActionProvider",
        uri,
        range,
        vscode.CodeActionKind.QuickFix.value,
      );
    } catch (err) {
      if (attempt >= 5 || !String(err).includes("Canceled")) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

async function open(name: string): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument(path.join(FIXTURES, name));
  return vscode.window.showTextDocument(doc);
}

describe("ShieldLint extension", () => {
  let api: ShieldLintApi;

  before(async () => {
    const ext = vscode.extensions.getExtension<ShieldLintApi>("shieldlint.shieldlint");
    assert.ok(ext, "extension is installed");
    await open("vulnerable.js");
    api = await ext.activate();
  });

  afterEach(async () => {
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
  });

  it("reports findings as diagnostics with source, rule code and docs link", async () => {
    const editor = await open("vulnerable.js");
    const diags = await waitFor(() => {
      const d = shieldlint(editor.document.uri);
      return d.length >= 4 ? d : undefined;
    }, "diagnostics");
    assert.deepEqual([...new Set(diags.map(ruleOf))].sort(), ["SL002", "SL003", "SL004", "SL010"]);
    const sl004 = diags.find((d) => ruleOf(d) === "SL004")!;
    assert.equal(sl004.severity, vscode.DiagnosticSeverity.Error);
    assert.equal(sl004.range.start.line, 9);
    const code = sl004.code as { target: vscode.Uri };
    assert.equal(code.target.toString(), "https://shieldlint.dev/rules/SL004");
  });

  it("reports nothing for the safe file", async () => {
    const editor = await open("safe.js");
    await waitFor(() => api.scanner.resultFor(editor.document), "scan of safe.js");
    assert.deepEqual(shieldlint(editor.document.uri), []);
  });

  it("shows the explanation and suggestion on hover", async () => {
    const editor = await open("vulnerable.js");
    await waitFor(() => api.scanner.resultFor(editor.document), "scan");
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      "vscode.executeHoverProvider",
      editor.document.uri,
      new vscode.Position(9, 40), // inside the SQL string
    );
    const text = hovers
      .flatMap((h) => h.contents)
      .map((c) => (typeof c === "string" ? c : "value" in c ? c.value : ""))
      .join("\n");
    assert.match(text, /ShieldLint SL004/);
    assert.match(text, /SQL injection/i);
    assert.match(text, /Suggested fix/);
  });

  it("offers a Quick Fix that removes the finding once applied", async () => {
    const editor = await open("vulnerable.js");
    const uri = editor.document.uri;
    await waitFor(() => api.scanner.resultFor(editor.document), "fresh scan");
    const sl003 = await waitFor(() => shieldlint(uri).find((d) => ruleOf(d) === "SL003"), "SL003");
    const actions = await quickFixes(uri, sl003.range);
    const fix = actions.find((a) => a.title.includes("process.env.JWT_SECRET"));
    assert.ok(fix?.edit, `quick fix offered (got: ${actions.map((a) => a.title).join(", ")})`);
    assert.equal(fix.isPreferred, true);
    assert.ok(await vscode.workspace.applyEdit(fix.edit));
    assert.match(editor.document.lineAt(6).text, /process\.env\.JWT_SECRET/);
    await waitFor(
      () => (shieldlint(uri).some((d) => ruleOf(d) === "SL003") ? undefined : true),
      "SL003 to disappear after the fix",
    );
  });

  it("offers no Quick Fixes for an out-of-date scan", async () => {
    const editor = await open("vulnerable.js");
    await waitFor(() => api.scanner.resultFor(editor.document), "fresh scan");
    const sl003 = shieldlint(editor.document.uri).find((d) => ruleOf(d) === "SL003")!;
    await editor.edit((b) => b.insert(new vscode.Position(0, 0), "// edit\n"));
    // The re-scan is still debounced: the old findings must not produce (wrong) edits.
    const actions = await quickFixes(editor.document.uri, sl003.range);
    assert.equal(actions.filter((a) => a.title.includes("process.env")).length, 0);
  });

  it("offers the websec-kit setup fix as not preferred", async () => {
    const editor = await open("vulnerable.js");
    const uri = editor.document.uri;
    // Wait for a scan of the *current* version: quick fixes are only offered for fresh results.
    await waitFor(() => api.scanner.resultFor(editor.document), "fresh scan");
    const sl002 = await waitFor(() => shieldlint(uri).find((d) => ruleOf(d) === "SL002"), "SL002");
    const actions = await quickFixes(uri, sl002.range);
    const setup = actions.find((a) => a.title.startsWith("Add websec-kit"));
    assert.ok(setup, `websec setup fix offered (got: ${actions.map((a) => a.title).join(" | ")})`);
    assert.notEqual(setup.isPreferred, true);
  });

  it("debounces re-scans while typing (about 500 ms)", async () => {
    const editor = await open("safe.js");
    const uri = editor.document.uri;
    await waitFor(() => api.scanner.resultFor(editor.document), "first scan");
    const end = editor.document.lineAt(editor.document.lineCount - 1).range.end;
    const typedAt = Date.now();
    await editor.edit((b) => b.insert(end, `\nconst apiKey = "abcd1234efgh5678";\n`));
    // Right after typing, the old (clean) result is still shown.
    assert.equal(shieldlint(uri).length, 0);
    await waitFor(() => (shieldlint(uri).length > 0 ? true : undefined), "debounced re-scan");
    const elapsed = Date.now() - typedAt;
    assert.ok(elapsed >= 450, `re-scan waited for the pause (${elapsed} ms)`);
  });

  it("shows the issue count in the status bar", async () => {
    const editor = await open("vulnerable.js");
    const findings = await waitFor(() => api.scanner.resultFor(editor.document), "scan");
    await waitFor(
      () => (api.status.text === `$(shield) ${findings.length}` ? true : undefined),
      "status text",
    );
  });
});
