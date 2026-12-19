import type { Finding, Severity } from "./types.js";

export type SeverityCounts = Record<Severity, number>;
export type Grade = "A" | "B" | "C" | "D" | "F";

/** Points lost the first time a rule reports something. */
const FIRST: SeverityCounts = { error: 15, warning: 5, info: 1 };
/** Every further finding of the same rule, up to a maximum per rule. */
const REPEAT = 2;
const MAX_REPEATS = 10;

export function countBySeverity(findings: readonly Finding[]): SeverityCounts {
  const counts: SeverityCounts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}

/**
 * Security score of a file, 100 (nothing found) to 0.
 *
 * The number of *different* problems matters most: ten copies of one mistake are one thing to
 * learn and fix, ten different mistakes are not. If a rule reports several severities, its worst
 * one counts.
 */
export function scoreOf(findings: readonly Finding[]): number {
  const rules = new Map<string, { first: number; count: number }>();
  for (const f of findings) {
    const r = rules.get(f.ruleId) ?? { first: 0, count: 0 };
    rules.set(f.ruleId, { first: Math.max(r.first, FIRST[f.severity]), count: r.count + 1 });
  }
  let score = 100;
  for (const { first, count } of rules.values())
    score -= first + Math.min(MAX_REPEATS, (count - 1) * REPEAT);
  return Math.max(0, score);
}

export function gradeOf(score: number): Grade {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
}
