/**
 * The code editor from VS Code, bundled with the site: nothing is loaded from other servers. Only
 * the features used here are imported. VS Code's own TypeScript checks are left out, so every
 * squiggle in the editor comes from ShieldLint.
 */
import * as monaco from "monaco-editor/editor/editor.api.js";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import "monaco-editor/features/bracketMatching/register.js";
import "monaco-editor/features/clipboard/register.js";
import "monaco-editor/features/codeEditor/register.js";
import "monaco-editor/features/comment/register.js";
import "monaco-editor/features/contextmenu/register.js";
import "monaco-editor/features/find/register.js";
import "monaco-editor/features/folding/register.js";
import "monaco-editor/features/hover/register.js";
import "monaco-editor/features/indentation/register.js";
import "monaco-editor/features/linesOperations/register.js";
import "monaco-editor/features/placeholderText/register.js";
import "monaco-editor/features/toggleTabFocusMode/register.js";
import "monaco-editor/features/wordOperations/register.js";
import "monaco-editor/languages/definitions/javascript/register.js";
import "monaco-editor/languages/definitions/typescript/register.js";
import type { Finding } from "@shieldlint/core";
import { useEffect, useEffectEvent, useRef } from "react";
import { useTheme } from "../theme.js";

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

// VS Code's own themes, with a placeholder that is dark (or light) enough to read.
monaco.editor.defineTheme("sl-light", {
  base: "vs",
  inherit: true,
  rules: [],
  colors: { "editor.placeholder.foreground": "#52605b" },
});
monaco.editor.defineTheme("sl-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: { "editor.placeholder.foreground": "#a3b1ab" },
});

const SEVERITY = {
  error: monaco.MarkerSeverity.Error,
  warning: monaco.MarkerSeverity.Warning,
  info: monaco.MarkerSeverity.Info,
};

interface Props {
  value: string;
  filename?: string;
  readOnly?: boolean;
  label: string;
  /** Findings to underline. */
  findings: Finding[];
  /** The finding that is open in the list: its line is highlighted and scrolled into view. */
  active: Finding | null;
  onChange?: (value: string) => void;
  onSubmit?: () => void;
}

/** Core positions start at 0, Monaco's at 1. */
const toRange = ({ range: { start, end } }: Finding): monaco.IRange => ({
  startLineNumber: start.line + 1,
  startColumn: start.column + 1,
  endLineNumber: end.line + 1,
  endColumn: end.column + 1,
});

export default function MonacoEditor(props: Props) {
  const { value, filename, readOnly = false, label, findings, active } = props;
  const container = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const highlight = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const theme = useTheme();

  const onChange = useEffectEvent((text: string) => {
    if (text !== value) props.onChange?.(text);
  });
  const onSubmit = useEffectEvent(() => props.onSubmit?.());
  const create = useEffectEvent((element: HTMLElement) =>
    monaco.editor.create(element, {
      value,
      language: "javascript",
      readOnly,
      ariaLabel: label,
      placeholder: "Paste your Express code here",
      automaticLayout: true,
      fontFamily: "'IBM Plex Mono', Consolas, monospace",
      fontSize: 13.5,
      lineHeight: 21,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      renderLineHighlight: "none",
      padding: { top: 12, bottom: 12 },
      tabSize: 2,
      fixedOverflowWidgets: true,
      // Let the page scroll on when the editor has reached its end.
      scrollbar: { alwaysConsumeMouseWheel: false },
    }),
  );

  useEffect(() => {
    const editor = create(container.current!);
    editorRef.current = editor;
    highlight.current = editor.createDecorationsCollection();
    editor.onDidChangeModelContent(() => onChange(editor.getValue()));
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => onSubmit());
    // Monaco measures letters once. Do it again when our font has arrived.
    void document.fonts.ready.then(() => monaco.editor.remeasureFonts());
    return () => {
      editorRef.current = null;
      editor.getModel()?.dispose();
      editor.dispose();
    };
  }, []);

  useEffect(() => monaco.editor.setTheme(theme === "dark" ? "sl-dark" : "sl-light"), [theme]);

  useEffect(() => {
    const model = editorRef.current?.getModel();
    // Typing already changed the model; setting the same text again would move the cursor.
    if (!model || model.getValue() === value) return;
    if (value.includes("\r\n") !== (model.getEOL() === "\r\n")) return model.setValue(value);
    // Unlike setValue(), this can be undone with Ctrl+Z, for example after applying a fix.
    model.pushStackElement();
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: value }], () => null);
    model.pushStackElement();
  }, [value]);

  useEffect(() => {
    const model = editorRef.current?.getModel();
    const language = /\.[cm]?tsx?$/i.test(filename ?? "") ? "typescript" : "javascript";
    if (model) monaco.editor.setModelLanguage(model, language);
  }, [filename]);

  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      "shieldlint",
      findings.map((f) => ({
        ...toRange(f),
        severity: SEVERITY[f.severity],
        message: f.message,
        source: "ShieldLint",
        code: f.ruleId,
      })),
    );
  }, [findings]);

  useEffect(() => {
    highlight.current?.set(
      active
        ? [{ range: toRange(active), options: { isWholeLine: true, className: "sl-active-line" } }]
        : [],
    );
    if (active) editorRef.current?.revealLineInCenterIfOutsideViewport(active.range.start.line + 1);
  }, [active]);

  return <div ref={container} className="h-full" />;
}
