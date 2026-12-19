/**
 * Public types for the ShieldLint scanner.
 *
 * Positions are 0-based for both line and column (the same convention as
 * VS Code and the Language Server Protocol). Babel reports 1-based lines, so
 * the conversion happens in one place: `toRange()` in context.ts.
 */

export type Severity = "error" | "warning" | "info";

export interface Position {
  line: number;
  column: number;
}

export interface Range {
  start: Position;
  end: Position;
}

/** A minimal text change. An insert is a replace with an empty range. */
export interface TextEdit {
  range: Range;
  newText: string;
}

export interface Fix {
  /** Shown as the Quick Fix title, e.g. "Add websec-kit security middleware". */
  title: string;
  edits: TextEdit[];
  /** Name of an npm package the fixed code imports (e.g. "websec-kit"). */
  needsImport?: string;
  /**
   * False when the fix changes how the app behaves (e.g. turns on CSRF), so editors don't
   * present it as the obvious choice. Defaults to true.
   */
  isPreferred?: boolean;
  /** True when "Fix all" must skip this fix; the user has to apply it deliberately. */
  excludeFromFixAll?: boolean;
}

/** One of several fixes for a finding: only the user knows which one fits their project. */
export interface FixChoice extends Fix {
  /** What sets it apart from the others, e.g. "PostgreSQL ($1)". */
  label: string;
}

export interface Finding {
  /** Rule id, e.g. "SL001". */
  ruleId: string;
  severity: Severity;
  /** One line, shown as the squiggle message. */
  message: string;
  /** Markdown: what is wrong, why it is dangerous, an example attack. */
  explanation: string;
  /** Link to the rule's docs page on the web app. */
  docsUrl: string;
  range: Range;
  /** Present only when the rule can fix the problem safely. */
  fix?: Fix;
  /** Alternatives to pick from when there is no single right fix. Never part of "Fix all". */
  choices?: FixChoice[];
  /** Example fix code, for findings that are not auto-fixable. */
  suggestion?: string;
}

/** Per-rule settings: `false` turns a rule off, a severity overrides its default. */
export type RuleSetting = boolean | Severity | { enabled?: boolean; severity?: Severity };

export type RuleConfig = Record<string, RuleSetting>;

export interface ScanOptions {
  /** Used to pick parser plugins (.ts / .tsx / .js / .jsx). */
  filename?: string;
  rules?: RuleConfig;
  /** Extra route paths that count as authentication routes (SL002). */
  extraAuthRoutes?: string[];
}

/** What a rule reports; `scan()` fills in ruleId, explanation, docsUrl and the final severity. */
export interface RuleReport {
  /** The node to underline. */
  node: import("@babel/types").Node;
  message: string;
  /** Overrides the rule's default severity for this one report (e.g. lower when unsure). */
  severity?: Severity;
  fix?: Fix;
  choices?: FixChoice[];
  suggestion?: string;
}

export interface Rule {
  id: string;
  name: string;
  severity: Severity;
  /** One sentence, for settings UI and the rules list. */
  description: string;
  /** Markdown shown on hover and on the docs page: what, why, example attack. */
  explanation: string;
  check(ctx: import("./context.js").ScanContext): RuleReport[];
}
