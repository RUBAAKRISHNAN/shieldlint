import type { Finding, TextEdit } from "../types.js";
import { applyEdits, offsetAt } from "./apply.js";

export interface FixAllResult {
  code: string;
  /** Findings that were fixed, in the order they were applied. */
  fixed: Finding[];
}

/**
 * Apply every fix that is allowed in "Fix all".
 *
 * Works in rounds: apply a set of fixes that don't touch each other, scan again, repeat.
 * Re-scanning matters because one fix can change what another should do: two fixes may both
 * want to add the same import, or one may move a line that the other edits. A fix is applied
 * completely or not at all, never half of its edits.
 */
export function runFixAll(code: string, scanCode: (code: string) => Finding[]): FixAllResult {
  const fixed: Finding[] = [];
  let remaining = Infinity;
  for (;;) {
    const findings = scanCode(code);
    const fixable = findings.filter((f) => f.fix && !f.fix.excludeFromFixAll);
    // Every round must make progress; this also rules out an endless loop.
    if (fixable.length === 0 || fixable.length >= remaining) break;
    remaining = fixable.length;

    const taken: { start: number; end: number }[] = [];
    const edits: TextEdit[] = [];
    for (const f of fixable) {
      const own = f.fix?.edits ?? [];
      const spans = own.map((e) => ({
        start: offsetAt(code, e.range.start),
        end: offsetAt(code, e.range.end),
      }));
      // Touching counts as a conflict: two inserts at one spot would have an unclear order.
      if (spans.some((s) => taken.some((x) => s.start <= x.end && x.start <= s.end))) continue;
      taken.push(...spans);
      edits.push(...own);
      fixed.push(f);
    }
    code = applyEdits(code, edits);
  }
  return { code, fixed };
}
