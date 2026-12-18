/**
 * Fixture harness. Layout:
 *   test/fixtures/<RULE_ID>/vulnerable/*.{js,ts}  -> must report RULE_ID at least once
 *   test/fixtures/<RULE_ID>/safe/*.{js,ts}        -> must report RULE_ID zero times
 * Every rule needs at least 3 of each. For auto-fixable findings, applying the fix and
 * re-scanning must make that finding disappear.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applyEdits, scan, type Finding, type Rule } from "../src/index.js";

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export interface Fixture {
  name: string;
  filename: string;
  code: string;
}

export function loadFixtures(dir: string): Fixture[] {
  const full = join(FIXTURES, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full)
    .filter((f) => /\.[cm]?[jt]sx?$/.test(f))
    .sort()
    .map((f) => ({ name: f, filename: join(full, f), code: readFileSync(join(full, f), "utf8") }));
}

export function findingsFor(rule: Rule, fx: Fixture): Finding[] {
  return scan(fx.code, { filename: fx.filename }, [rule]).filter((f) => f.ruleId === rule.id);
}

export function describeRuleFixtures(rule: Rule): void {
  const vulnerable = loadFixtures(join(rule.id, "vulnerable"));
  const safe = loadFixtures(join(rule.id, "safe"));

  describe(`${rule.id} ${rule.name} fixtures`, () => {
    it("has at least 3 vulnerable and 3 safe fixtures", () => {
      expect(vulnerable.length).toBeGreaterThanOrEqual(3);
      expect(safe.length).toBeGreaterThanOrEqual(3);
    });

    for (const fx of vulnerable) {
      it(`reports vulnerable/${fx.name}`, () => {
        expect(findingsFor(rule, fx).length).toBeGreaterThan(0);
      });

      it(`fixes in vulnerable/${fx.name} remove the finding`, () => {
        let code = fx.code;
        // Apply one fix at a time and re-scan, as a user clicking Quick Fixes would.
        for (let guard = 0; guard < 20; guard++) {
          const fixable = scan(code, { filename: fx.filename }, [rule]).find((f) => f.fix);
          if (!fixable?.fix) break;
          const before = scan(code, { filename: fx.filename }, [rule]).length;
          code = applyEdits(code, fixable.fix.edits);
          const after = scan(code, { filename: fx.filename }, [rule]);
          expect(after.length, `fix "${fixable.fix.title}" must reduce findings`).toBeLessThan(
            before,
          );
        }
      });
    }

    for (const fx of safe) {
      it(`does not report safe/${fx.name}`, () => {
        expect(findingsFor(rule, fx)).toEqual([]);
      });
    }
  });
}
