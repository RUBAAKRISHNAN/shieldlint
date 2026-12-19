import type { Finding, Severity } from "./types.js";

export type SeverityCounts = Record<Severity, number>;

/** Points lost per finding. One error already keeps a file below 90. */
const COST: SeverityCounts = { error: 15, warning: 5, info: 1 };

export function countBySeverity(findings: readonly Finding[]): SeverityCounts {
  const counts: SeverityCounts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}

/** Security score of a file: 100 = nothing found, 0 = many serious problems. */
export function scoreOf(counts: SeverityCounts): number {
  const lost = counts.error * COST.error + counts.warning * COST.warning + counts.info * COST.info;
  return Math.max(0, 100 - lost);
}
