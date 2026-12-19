import { allowDuplicateDeclarations, ScanContext } from "./context.js";
import { runFixAll, type FixAllResult } from "./fixes/fixAll.js";
import { parseCode } from "./parser.js";
import { rules as allRules } from "./rules/index.js";
import { applySuppressions } from "./suppress.js";
import type { Finding, Rule, RuleConfig, ScanOptions, Severity } from "./types.js";

export * from "./types.js";
export { ScanContext } from "./context.js";
export { parseCode } from "./parser.js";
export { applyEdits, offsetAt } from "./fixes/apply.js";
export { diffEdits } from "./fixes/diff.js";
export { countBySeverity, gradeOf, scoreOf, type Grade, type SeverityCounts } from "./score.js";
export { findSecretValues, maskSecret, maskSecrets } from "./secrets.js";
export { suppressLineEdit } from "./suppress.js";
export type { FixAllResult } from "./fixes/fixAll.js";

/** Base URL of the rule docs on the web app; each finding links to `${DOCS_BASE_URL}/SL001`. */
export const DOCS_BASE_URL = "https://getshieldlint.vercel.app/rules";

export function listRules(): ReadonlyArray<Omit<Rule, "check">> {
  return allRules.map(({ check: _check, ...meta }) => meta);
}

/** Apply user settings: `false` disables a rule; a severity string (or object) overrides it. */
function resolveRule(
  rule: Rule,
  config: RuleConfig | undefined,
): { enabled: boolean; severity?: Severity } {
  const setting = config?.[rule.id];
  if (setting === undefined || setting === true) return { enabled: true };
  if (setting === false) return { enabled: false };
  if (typeof setting === "string") return { enabled: true, severity: setting };
  return {
    enabled: setting.enabled !== false,
    ...(setting.severity ? { severity: setting.severity } : {}),
  };
}

/**
 * Scan one file and return its findings, sorted by position.
 * Never throws: unparseable code gives no findings, and a crashing rule is skipped
 * so one bug in a rule can never break the editor experience.
 */
export function scan(code: string, options: ScanOptions = {}, rules: Rule[] = allRules): Finding[] {
  const parsed = parseCode(code, options.filename);
  if (!parsed) return [];

  let ctx: ScanContext;
  try {
    ctx = allowDuplicateDeclarations(() => new ScanContext(code, parsed, options));
  } catch {
    return [];
  }

  const findings: Finding[] = [];
  for (const rule of rules) {
    const { enabled, severity } = resolveRule(rule, options.rules);
    if (!enabled) continue;
    let reports;
    try {
      reports = rule.check(ctx);
    } catch {
      continue;
    }
    for (const r of reports) {
      const finding: Finding = {
        ruleId: rule.id,
        // A user override wins; otherwise the rule may lower the severity when unsure.
        severity: severity ?? r.severity ?? rule.severity,
        message: r.message,
        explanation: rule.explanation,
        docsUrl: `${DOCS_BASE_URL}/${rule.id}`,
        range: ctx.toRange(r.node),
      };
      if (r.fix) finding.fix = r.fix;
      if (r.choices?.length) finding.choices = r.choices;
      if (r.suggestion) finding.suggestion = r.suggestion;
      findings.push(finding);
    }
  }
  return applySuppressions(findings, parsed.ast.comments).sort(
    (a, b) =>
      a.range.start.line - b.range.start.line || a.range.start.column - b.range.start.column,
  );
}

/**
 * Fix everything that is safe to fix in bulk. Fixes that change how the app behaves
 * (`excludeFromFixAll`) are skipped, and so are suppressed findings and disabled rules.
 */
export function fixAll(
  code: string,
  options: ScanOptions = {},
  rules: Rule[] = allRules,
): FixAllResult {
  return runFixAll(code, (c) => scan(c, options, rules));
}
