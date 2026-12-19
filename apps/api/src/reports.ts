/** Turning a scan result into what is stored, and a stored report back into what is sent. */
import { createHash } from "node:crypto";
import {
  DOCS_BASE_URL,
  gradeOf,
  listRules,
  maskSecrets,
  type Finding,
  type SeverityCounts,
} from "@shieldlint/core";
import type { ScanOutput } from "./scanPool.js";

/** Explanations are the same for every finding of a rule, so they are added back on reading. */
type StoredFinding = Omit<Finding, "explanation" | "docsUrl">;

/** The JSON in Report.findings. */
export interface StoredFindings {
  counts: SeverityCounts;
  incomplete: boolean;
  items: StoredFinding[];
}

export interface NewReport {
  codeHash: string;
  code: string | null;
  findings: StoredFindings;
  score: number;
}

export interface SavedReport extends NewReport {
  id: string;
  createdAt: Date;
}

/** The database behind the API. Tests use an in-memory version of this. */
export interface ReportStore {
  create(report: NewReport): Promise<{ id: string; createdAt: Date }>;
  find(id: string): Promise<SavedReport | null>;
}

/**
 * PostgreSQL's JSON can't hold NUL characters or half surrogate pairs, but code can contain them
 * as escapes ("\u0000" in a route path) that end up in a message.
 */
function storable<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_key, v: unknown) =>
    typeof v === "string" ? v.replace(/\0|\p{Surrogate}/gu, "\uFFFD") : v,
  ) as T;
}

export function toNewReport(
  code: string,
  { result, secrets }: ScanOutput,
  wantsCode: boolean,
): NewReport {
  // A report is a public link. Code with a secret in it is never stored, whatever was asked.
  const saveCode = wantsCode && secrets.length === 0;
  const items = result.findings.map((f): StoredFinding => {
    const { explanation: _e, docsUrl: _d, fix, choices, suggestion, ...rest } = f;
    // Messages quote short pieces of code, such as a cookie name, and those can be a secret.
    rest.message = maskSecrets(rest.message, secrets);
    // A fix can quote the code (moving a middleware copies it), so it is only kept with consent.
    return {
      ...rest,
      ...(suggestion ? { suggestion: maskSecrets(suggestion, secrets) } : {}),
      ...(saveCode && fix ? { fix } : {}),
      ...(saveCode && choices ? { choices } : {}),
    };
  });
  return {
    codeHash: createHash("sha256").update(code).digest("hex"),
    code: saveCode ? code : null,
    findings: storable({ counts: result.counts, incomplete: result.incomplete, items }),
    score: result.score,
  };
}

const explanations = new Map(listRules().map((r) => [r.id, r.explanation]));

export function toResponse(report: SavedReport): object {
  const { counts, incomplete, items } = report.findings;
  return {
    id: report.id,
    createdAt: report.createdAt.toISOString(),
    codeHash: report.codeHash,
    code: report.code,
    score: report.score,
    grade: gradeOf(report.score),
    counts,
    incomplete,
    findings: items.map((f) => ({
      ...f,
      explanation: explanations.get(f.ruleId) ?? "",
      docsUrl: `${DOCS_BASE_URL}/${f.ruleId}`,
    })),
  };
}
