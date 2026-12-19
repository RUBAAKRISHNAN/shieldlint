/**
 * Runs in a worker thread (see scanPool.ts): receives code, answers with the scan result.
 * Node runs this file directly in development, so only use types that can simply be erased.
 */
import { parentPort } from "node:worker_threads";
import { countBySeverity, parseCode, scan, scoreOf } from "@shieldlint/core";
import type { ScanJob, ScanOutcome } from "./scanPool.js";

/** A crafted file can have 10,000+ findings (25 MB as JSON). Nobody reads that many. */
const MAX_FINDINGS = 500;

function run({ code, filename }: ScanJob): ScanOutcome {
  const parsed = parseCode(code, filename);
  // The parser repairs broken code by blanking out what it can't read. If that leaves nothing,
  // this isn't JavaScript, and "no findings, score 100" would be a lie.
  if (!parsed || (parsed.recovered && parsed.ast.program.body.length === 0)) return { ok: false };
  const all = scan(code, { filename });
  const counts = countBySeverity(all);
  return {
    ok: true,
    result: {
      score: scoreOf(counts),
      counts,
      incomplete: parsed.recovered || parsed.errors.length > 0,
      findings: all.slice(0, MAX_FINDINGS),
    },
  };
}

parentPort?.on("message", (job: ScanJob) => parentPort?.postMessage(run(job)));
