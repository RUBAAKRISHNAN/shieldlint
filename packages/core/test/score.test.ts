import { describe, expect, it } from "vitest";
import {
  countBySeverity,
  findSecretValues,
  gradeOf,
  maskSecrets,
  scan,
  scoreOf,
  type Finding,
  type Severity,
} from "../src/index.js";

const findings = (...list: [ruleId: string, severity: Severity, times?: number][]): Finding[] =>
  list.flatMap(([ruleId, severity, times = 1]) =>
    Array.from({ length: times }, () => ({ ruleId, severity }) as Finding),
  );

describe("score", () => {
  it("counts a rule once at full weight", () => {
    expect(scoreOf([])).toBe(100);
    expect(scoreOf(findings(["SL004", "error"]))).toBe(85);
    expect(scoreOf(findings(["SL004", "error"], ["SL001", "warning"], ["SL015", "info"]))).toBe(79);
  });

  it("takes 2 points per repeat, at most 10 per rule", () => {
    expect(scoreOf(findings(["SL004", "error", 2]))).toBe(83);
    expect(scoreOf(findings(["SL004", "error", 6]))).toBe(75);
    expect(scoreOf(findings(["SL004", "error", 500]))).toBe(75);
    expect(scoreOf(findings(["SL015", "info", 500]))).toBe(89);
  });

  it("uses a rule's worst severity, in any order", () => {
    expect(scoreOf(findings(["SL002", "info"], ["SL002", "error"]))).toBe(83);
    expect(scoreOf(findings(["SL002", "error"], ["SL002", "info"]))).toBe(83);
  });

  it("never goes below 0", () => {
    const all = Array.from({ length: 15 }, (_, i) => [`R${i}`, "error", 9] as const);
    expect(scoreOf(findings(...all.map((x) => [...x] as [string, Severity, number])))).toBe(0);
  });

  it("gives a letter grade", () => {
    const grades = [100, 90, 89, 75, 74, 60, 59, 40, 39, 0].map(gradeOf).join("");
    expect(grades).toBe("AABBCCDDFF");
  });

  it("counts findings by severity", () => {
    const code = `const app = express();\napp.use(express.json());\nconst apiKey = "abcd1234efgh";`;
    expect(countBySeverity(scan(code))).toEqual({ error: 1, warning: 1, info: 1 });
  });
});

describe("secret values", () => {
  it("finds every value SL003 reports, even when the warning is switched off", () => {
    const code = `/* shieldlint-disable SL003 */
const apiKey = "abcd1234efgh";
const dbPassword = process.env.DB_PASSWORD || 'p\\u0061ss-word-1';
fetch(url, { headers: { Authorization: "Bearer ghp_${"a1".repeat(18)}" } });`;
    expect(scan(code)).toEqual([]);
    const secrets = findSecretValues(code);
    expect(secrets).toContain("abcd1234efgh");
    expect(secrets).toContain("pass-word-1");
    expect(secrets).toContain("p\\u0061ss-word-1");
    expect(secrets).toContain(`ghp_${"a1".repeat(18)}`);
    expect(findSecretValues("const apiKey = process.env.API_KEY;")).toEqual([]);
    expect(findSecretValues("const a = 1; ((")).toEqual([]);
  });

  it("keeps 4 characters of a long secret and nothing of a short one", () => {
    expect(maskSecrets('Cookie "abcd1234efgh" and "hunter2"', ["abcd1234efgh", "hunter2"])).toBe(
      'Cookie "abcd****" and "****"',
    );
  });
});
