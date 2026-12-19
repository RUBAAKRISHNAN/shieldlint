/** Settings, Fix All, suppression, workspace scan, report and the websec-kit installer. */
import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { listRules } from "@shieldlint/core";
import type { ShieldLintApi } from "../../extension.js";
import { INSTALL_COMMAND, installWebsecKit, type InstallUi } from "../../installWebsecKit.js";
import { reportHtml } from "../../report.js";
import type { WorkspaceSummary } from "../../workspaceScan.js";
import { codeActions, FIXTURES, open, ruleOf, shieldlint, waitFor } from "./util.js";

/** Change settings for one test and put the old values back afterwards. */
async function withSettings(values: Record<string, unknown>, run: () => Promise<void>) {
  const config = vscode.workspace.getConfiguration("shieldlint");
  const old = Object.keys(values).map((k) => [k, config.inspect(k)?.globalValue] as const);
  try {
    for (const [k, v] of Object.entries(values))
      await config.update(k, v, vscode.ConfigurationTarget.Global);
    await run();
  } finally {
    for (const [k, v] of old) await config.update(k, v, vscode.ConfigurationTarget.Global);
  }
}

const activeEditor = (): vscode.TextEditor | undefined => vscode.window.activeTextEditor;

describe("ShieldLint phase 4", () => {
  let api: ShieldLintApi;
  let tmp: string;

  before(async () => {
    const ext = vscode.extensions.getExtension<ShieldLintApi>("shieldlint.shieldlint");
    assert.ok(ext);
    api = await ext.activate();
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "shieldlint-"));
  });
  after(() => fs.rm(tmp, { recursive: true, force: true }));
  afterEach(() => vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor"));

  async function openTemp(name: string, code: string): Promise<vscode.TextEditor> {
    const file = path.join(tmp, name);
    await fs.writeFile(file, code);
    const editor = await open(file);
    await waitFor(() => api.scanner.resultFor(editor.document), "scan");
    return editor;
  }
  const rulesIn = (uri: vscode.Uri): string[] => [...new Set(shieldlint(uri).map(ruleOf))].sort();

  const FIXABLE = [
    `const app = express();`,
    `app.use(helmet());`,
    `app.use(express.json());`,
    `app.get("/", (req, res) => {`,
    `  res.cookie("a", "b");`,
    `  res.end();`,
    `});`,
    ``,
  ].join("\r\n");

  describe("settings", () => {
    it("has a setting for every rule", () => {
      const properties = vscode.extensions.getExtension("shieldlint.shieldlint")?.packageJSON
        .contributes.configuration.properties as Record<string, { description?: string }>;
      for (const r of listRules()) {
        const description = properties[`shieldlint.rules.${r.id}`]?.description;
        assert.equal(description, `${r.description} (default: ${r.severity})`);
      }
    });

    it("turns a rule off and changes a severity without reopening the file", async () => {
      const editor = await open("vulnerable.js");
      const uri = editor.document.uri;
      await waitFor(() => (rulesIn(uri).includes("SL003") ? true : undefined), "SL003");
      await withSettings({ "rules.SL003": "off", "rules.SL004": "warning" }, async () => {
        await waitFor(() => (rulesIn(uri).includes("SL003") ? undefined : true), "SL003 off");
        const sl004 = await waitFor(
          () =>
            shieldlint(uri).find(
              (d) => ruleOf(d) === "SL004" && d.severity === vscode.DiagnosticSeverity.Warning,
            ),
          "SL004 as warning",
        );
        assert.ok(sl004);
      });
      await waitFor(() => (rulesIn(uri).includes("SL003") ? true : undefined), "SL003 again");
    });

    it("uses extraAuthRoutes", async () => {
      const editor = await openTemp(
        "extra.js",
        `const app = express();\napp.use(helmet());\napp.post("/magic-link", send);\n`,
      );
      const uri = editor.document.uri;
      assert.deepEqual(rulesIn(uri), []);
      await withSettings({ extraAuthRoutes: ["/magic-link"] }, async () => {
        await waitFor(() => (rulesIn(uri).includes("SL002") ? true : undefined), "SL002");
      });
    });
  });

  it("Disable SLxxx for this line adds a comment and hides the finding", async () => {
    const editor = await openTemp("disable.js", FIXABLE);
    const uri = editor.document.uri;
    const sl011 = shieldlint(uri).find((d) => ruleOf(d) === "SL011");
    assert.ok(sl011);
    const actions = await codeActions(uri, sl011.range, vscode.CodeActionKind.QuickFix);
    const disable = actions.find((a) => a.title === "Disable SL011 for this line");
    assert.ok(disable?.edit, actions.map((a) => a.title).join(" | "));
    assert.notEqual(disable.isPreferred, true);
    assert.ok(await vscode.workspace.applyEdit(disable.edit));
    assert.equal(
      editor.document.lineAt(4).text,
      "  // shieldlint-disable-next-line SL011",
      "comment above the line, same indentation",
    );
    await waitFor(() => (rulesIn(uri).includes("SL011") ? undefined : true), "SL011 hidden");
    assert.ok(rulesIn(uri).includes("SL015"), "other findings stay");
  });

  describe("Fix All", () => {
    it("is offered as source.fixAll.shieldlint and edits only the changed lines", async () => {
      const editor = await openTemp("fixall.js", FIXABLE);
      const doc = editor.document;
      const whole = new vscode.Range(0, 0, doc.lineCount, 0);
      const actions = await codeActions(doc.uri, whole, vscode.CodeActionKind.SourceFixAll);
      // VS Code's built-in TypeScript extension answers this request as well.
      const ours = actions.filter((a) => a.title.includes("ShieldLint"));
      assert.equal(ours.length, 1);
      const action = ours[0]!;
      assert.equal(action.kind?.value, "source.fixAll.shieldlint");
      assert.ok(action.edit);
      const lines = action.edit.entries().flatMap(([, e]) => e.map((x) => x.range.start.line));
      assert.deepEqual(lines, [2, 4]);
      assert.ok(await vscode.workspace.applyEdit(action.edit));
      await waitFor(() => (rulesIn(doc.uri).length === 0 ? true : undefined), "no findings");
    });

    it("works as a command and leaves behaviour-changing fixes alone", async () => {
      const editor = await open("vulnerable.js");
      await vscode.commands.executeCommand("shieldlint.fixAll");
      const text = editor.document.getText();
      assert.match(text, /s3cr3t-jwt-key-123/, "secrets are fixed one at a time");
      assert.match(text, /limit: "100kb"/);
      assert.doesNotMatch(text, /websec/);
    });

    it("runs on save only when the setting is on", async () => {
      const editor = await openTemp("save.js", FIXABLE);
      const doc = editor.document;
      const touch = (): Thenable<boolean> =>
        editor.edit((b) => b.insert(new vscode.Position(0, 0), "// x\n"));
      await touch();
      await doc.save();
      assert.doesNotMatch(doc.getText(), /limit/);
      await withSettings({ fixAllOnSave: true }, async () => {
        await touch();
        await doc.save();
        assert.match(await fs.readFile(doc.fileName, "utf8"), /limit: "100kb"/);
        assert.equal(doc.isDirty, false);
      });
    });
  });

  describe("workspace scan and report", () => {
    it("reports closed files and never lists a problem twice", async () => {
      const summary = await vscode.commands.executeCommand<WorkspaceSummary>(
        "shieldlint.scanWorkspace",
      );
      assert.equal(summary.cancelled, false);
      assert.equal(summary.scanned, 2, "vulnerable.js and safe.js");
      assert.deepEqual(
        summary.files.map((f) => path.basename(f.uri.path)),
        ["vulnerable.js"],
      );
      const { uri, findings } = summary.files[0]!;
      const listed = (): true | undefined =>
        shieldlint(uri).length === findings.length ? true : undefined;
      await waitFor(listed, "diagnostics of the closed file");
      const editor = await open("vulnerable.js");
      await waitFor(() => api.scanner.resultFor(editor.document), "live scan");
      await waitFor(listed, "no duplicates while open");
    });

    it("covers every JS/TS extension, but not node_modules, dist or build", async () => {
      const dir = path.join(FIXTURES, "tmp-scan");
      const code = "exports.run = (req, res) => eval(req.query.x);\n";
      const wanted = ["a.js", "b.mjs", "c.cjs", "d.jsx", "e.ts", "f.tsx"];
      const ignored = ["node_modules/x.js", "dist/x.js", "pkg/build/x.js", "g.d.ts", "h.min.js"];
      try {
        for (const f of [...wanted, ...ignored]) {
          await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true });
          await fs.writeFile(path.join(dir, f), code);
        }
        const summary = await vscode.commands.executeCommand<WorkspaceSummary>(
          "shieldlint.scanWorkspace",
        );
        const found = summary.files.map((f) => f.uri.path).filter((p) => p.includes("/tmp-scan/"));
        assert.deepEqual(
          found.map((p) => path.basename(p)),
          wanted,
        );
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
      await vscode.commands.executeCommand("shieldlint.scanWorkspace"); // for the tests below
    });

    it("shows the report in a webview", async () => {
      await vscode.commands.executeCommand("shieldlint.showReport");
      const tab = await waitFor(
        () =>
          vscode.window.tabGroups.all
            .flatMap((g) => g.tabs)
            .find((t) => t.label === "ShieldLint Report"),
        "report tab",
      );
      await vscode.window.tabGroups.close(tab);
    });

    it("escapes everything that comes from the code base", () => {
      const summary = structuredClone({ ...api.workspace.last!, files: [] }) as WorkspaceSummary;
      const finding = { ...api.workspace.last!.files[0]!.findings[0]! };
      finding.message = `<img src=x onerror="alert(1)">`;
      summary.files = [{ uri: vscode.Uri.file("/x/<b>'\".js"), findings: [finding] }];
      const html = reportHtml(summary);
      assert.doesNotMatch(html, /<img|<b>'/);
      assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
      assert.match(html, /default-src 'none'/);
      assert.doesNotMatch(html, /<script/);
    });

    it("opens a finding from the report, but no file the report doesn't list", async () => {
      const { uri } = api.workspace.last!.files[0]!;
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
      const other = vscode.Uri.file(path.join(tmp, "save.js")).toString();
      await vscode.commands.executeCommand("shieldlint.openFinding", other, 0, 0);
      assert.ok(!activeEditor());
      await vscode.commands.executeCommand("shieldlint.openFinding", uri.toString(), 9, 4);
      const editor = activeEditor();
      assert.equal(editor?.document.uri.toString(), uri.toString());
      assert.equal(editor?.selection.active.line, 9);
    });
  });

  describe("Install websec-kit", () => {
    const folder = { uri: vscode.Uri.file("/project"), name: "project", index: 0 };
    async function run(answer: string | undefined, trusted = true): Promise<string[]> {
      const log: string[] = [];
      const ui = {
        showWarningMessage: (_m: string, o?: unknown) => {
          if (typeof o === "object") log.push("asked");
          return Promise.resolve(answer);
        },
        showWorkspaceFolderPick: () => Promise.resolve(folder),
        createTerminal: () => ({ show: () => {}, sendText: (s: string) => log.push(s) }),
      } as unknown as InstallUi;
      await installWebsecKit(ui, [folder], trusted);
      return log;
    }

    it("runs npm only after the user confirms", async () => {
      assert.deepEqual(await run("Install"), ["asked", INSTALL_COMMAND]);
      assert.deepEqual(await run(undefined), ["asked"]);
    });

    it("does nothing in an untrusted workspace", async () => {
      assert.deepEqual(await run("Install", false), []);
    });
  });
});
