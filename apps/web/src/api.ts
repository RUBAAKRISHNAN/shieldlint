/** The ShieldLint API, and turning its errors into sentences for the page. */
import type { Finding, Grade, Severity, SeverityCounts } from "@shieldlint/core";

const BASE = import.meta.env.VITE_API_URL ?? "";
export const MAX_CODE_BYTES = 200 * 1024;

export interface ScanResult {
  score: number;
  grade: Grade;
  counts: SeverityCounts;
  incomplete: boolean;
  hasSecrets: boolean;
  findings: Finding[];
}

export interface Report extends Omit<ScanResult, "hasSecrets"> {
  id: string;
  createdAt: string;
  codeHash: string;
  code: string | null;
}

export interface RuleInfo {
  id: string;
  name: string;
  severity: Severity;
  description: string;
  explanation: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

interface ErrorBody {
  error?: { message?: string; issues?: { message: string }[] };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError("Can't reach the ShieldLint server. Check your connection and try again.");
  }
  if (res.ok) return (await res.json()) as T;

  const { error } = (await res.json().catch(() => ({}))) as ErrorBody;
  if (res.status === 429)
    throw new ApiError("That was a lot of requests. Wait a few minutes and try again.", 429);
  if (res.status >= 500)
    throw new ApiError("The ShieldLint server has a problem. Try again in a moment.", res.status);
  const message = error?.issues?.[0]?.message ?? error?.message ?? "The request failed.";
  throw new ApiError(message, res.status);
}

const post = <T>(path: string, body: object): Promise<T> =>
  request<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export interface Submission {
  code: string;
  filename?: string;
}

export const scanCode = (s: Submission): Promise<ScanResult> => post("/scan", s);

export const saveReport = (
  s: Submission & { saveCode: boolean },
): Promise<{ id: string; codeSaved: boolean }> => post("/reports", s);

export const getReport = (id: string, signal: AbortSignal): Promise<Report> =>
  request(`/reports/${encodeURIComponent(id)}`, { signal });

let rules: Promise<RuleInfo[]> | undefined;

/** The rule list never changes while the page is open, so it is loaded once. */
export function getRules(): Promise<RuleInfo[]> {
  rules ??= request<{ rules: RuleInfo[] }>("/rules").then((r) => r.rules);
  rules.catch(() => (rules = undefined)); // a failed load may be tried again
  return rules;
}
