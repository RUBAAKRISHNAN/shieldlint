/**
 * Performance benchmark: `npm run bench`.
 *
 * Times what a user waits for: the minified extension bundle scanning an open 1,000-line
 * document, from reading the settings to publishing the diagnostics. The bundle runs in plain
 * Node with a small stand-in for the `vscode` module, so VS Code's own work doesn't add noise.
 *
 * 5 warm-up scans (V8 compiles hot code while it runs), then 50 timed scans. The median must be
 * under 100 ms; p95 shows the spread. On GitHub Actions the limit is 200 ms: its shared machines
 * are slower and uneven, so there it only catches a real slowdown.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { performance } from "node:perf_hooks";

const WARM_UP = 5;
const RUNS = 50;
const TARGET_MS = process.env.GITHUB_ACTIONS === "true" ? 200 : 100;

// --- Stand-in for the VS Code API --------------------------------------------------------------
const disposable = () => ({ dispose() {} });
class Range {
  constructor(...args) {
    this.args = args;
  }
}
class Diagnostic {
  constructor(range, message, severity) {
    Object.assign(this, { range, message, severity });
  }
}
class EventEmitter {
  listeners = [];
  event = (fn) => {
    this.listeners.push(fn);
    return disposable();
  };
  fire(e) {
    for (const fn of this.listeners) fn(e);
  }
  dispose() {}
}
class CodeActionKind {
  static QuickFix = new CodeActionKind();
  static SourceFixAll = new CodeActionKind();
  append() {
    return new CodeActionKind();
  }
}
let published = [];
const vscodeStub = {
  Range,
  Diagnostic,
  EventEmitter,
  CodeActionKind,
  ThemeColor: class {},
  DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2 },
  StatusBarAlignment: { Right: 2 },
  TextDocumentSaveReason: { Manual: 1 },
  Uri: { parse: (s) => ({ toString: () => s }) },
  commands: { registerCommand: disposable },
  languages: {
    createDiagnosticCollection: () => ({
      set: (_uri, diagnostics) => (published = diagnostics),
      delete() {},
      clear() {},
      dispose() {},
    }),
    registerHoverProvider: disposable,
    registerCodeActionsProvider: disposable,
  },
  window: {
    createStatusBarItem: () => ({ show() {}, hide() {}, dispose() {} }),
    onDidChangeActiveTextEditor: disposable,
  },
  workspace: {
    textDocuments: [],
    getConfiguration: () => ({ get: () => undefined }),
    onDidOpenTextDocument: disposable,
    onDidChangeTextDocument: disposable,
    onDidSaveTextDocument: disposable,
    onDidCloseTextDocument: disposable,
    onDidDeleteFiles: disposable,
    onWillSaveTextDocument: disposable,
    onDidChangeConfiguration: disposable,
  },
};

const require = createRequire(import.meta.url);
const Module = require("node:module");
const load = Module._load;
Module._load = (request, ...rest) =>
  request === "vscode" ? vscodeStub : load.call(Module, request, ...rest);

// --- The document ------------------------------------------------------------------------------
/** A varied ~1,000-line Express file, so most rules have real work to do. */
function bigFile(lines = 1000) {
  const out = [
    `const express = require("express");`,
    `const app = express();`,
    `app.use(express.json());`,
  ];
  for (let i = 0; out.length < lines; i++) {
    out.push(
      `app.get("/items/${i}/:id", async (req, res) => {`,
      `  const { id } = req.params;`,
      `  const q = req.query.q || "";`,
      `  const rows = await db.query("SELECT * FROM t WHERE id = $1 AND q = $2", [id, q]);`,
      `  if (!rows.length) return res.status(404).json({ error: "not found" });`,
      `  res.json(rows.map((r) => ({ ...r, n: ${i} })));`,
      `});`,
      `app.post("/items/${i}", async (req, res) => {`,
      `  const item = await Item.findOne({ _id: req.params.id, name: req.body.name });`,
      `  const file = path.join("uploads", req.body.file);`,
      `  fs.readFile(file, (err, data) => { if (err) return res.status(500).end(); });`,
      `  const user = jwt.verify(req.headers.authorization, process.env.JWT_SECRET);`,
      `  res.cookie("last", String(item.id), { httpOnly: true }).json({ user });`,
      `});`,
    );
  }
  return out.join("\n");
}

const code = bigFile();
const doc = {
  version: 1,
  languageId: "javascript",
  fileName: "/bench/server.js",
  uri: { scheme: "file", path: "/bench/server.js", toString: () => "file:///bench/server.js" },
  getText: () => code,
};

// --- Measure -----------------------------------------------------------------------------------
const extension = require(path.resolve(import.meta.dirname, "../dist/extension.js"));
const { scanner } = extension.activate({ subscriptions: [] });

const time = () => {
  const start = performance.now();
  scanner.scanNow(doc);
  return performance.now() - start;
};
for (let i = 0; i < WARM_UP; i++) time();

// The file must give the rules real work, or the number means nothing.
const ruleIds = new Set(published.map((d) => d.code.value));
if (ruleIds.size < 6) {
  console.error(`Benchmark is broken: only ${ruleIds.size} rules reported something.`);
  process.exit(1);
}

const times = Array.from({ length: RUNS }, time).sort((a, b) => a - b);
const percentile = (p) => times[Math.min(RUNS - 1, Math.ceil(p * RUNS) - 1)];
const median = (times[RUNS / 2 - 1] + times[RUNS / 2]) / 2;
const ms = (n) => `${n.toFixed(1)} ms`;
console.log(
  `${code.split("\n").length}-line scan, built extension, ${RUNS} runs after ${WARM_UP} warm-ups:\n` +
    `  median ${ms(median)}   p95 ${ms(percentile(0.95))}   min ${ms(times[0])}   max ${ms(times[RUNS - 1])}`,
);
const ok = median < TARGET_MS;
console.log(`${ok ? "PASS" : "FAIL"}: the median must be under ${TARGET_MS} ms`);
process.exit(ok ? 0 : 1);
