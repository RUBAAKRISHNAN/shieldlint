/**
 * Scans untrusted code in worker threads.
 *
 * Why: scanning is pure CPU work, and Node serves all requests on one thread. A normal file takes
 * milliseconds, but a crafted 200 KB file can keep the scanner busy for more than 25 seconds, and
 * one such request would freeze the API for everybody. In a worker it blocks nobody else, and a
 * scan that takes too long can be stopped from outside by terminating its thread.
 */
import { Worker } from "node:worker_threads";
import type { Finding, Grade, SeverityCounts } from "@shieldlint/core";

export interface ScanJob {
  code: string;
  filename?: string;
}

export interface ScanResult {
  score: number;
  grade: Grade;
  /** Counts of all findings, even when `findings` was cut off. */
  counts: SeverityCounts;
  /** True when the code has syntax errors, so problems may have been missed. */
  incomplete: boolean;
  /** True when the code contains a hard-coded secret; such code is never saved. */
  hasSecrets: boolean;
  findings: Finding[];
}

export interface ScanOutput {
  /** Safe to send to the person who submitted the code. */
  result: ScanResult;
  /** The secret values themselves. Only for masking them; never send, store or log this. */
  secrets: string[];
}

export type ScanOutcome = ({ ok: true } & ScanOutput) | { ok: false };

export type ScanService = (job: ScanJob) => Promise<ScanOutput>;

/** `status` and `expose` are what websec-kit's error handler uses to build the response. */
export class ScanError extends Error {
  readonly expose = true;
  constructor(
    readonly status: 422 | 503,
    message: string,
  ) {
    super(message);
    this.name = "ScanError";
  }
}

export interface ScanPoolOptions {
  size?: number;
  timeoutMs?: number;
  /** Requests that may wait for a free worker; more are refused with 503. */
  maxQueue?: number;
  workerUrl?: URL;
}

interface Task {
  job: ScanJob;
  resolve: (r: ScanOutput) => void;
  reject: (e: Error) => void;
}

/** scanWorker.js after a build, scanWorker.ts when the TypeScript source runs (dev, tests). */
const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
const DEFAULT_WORKER = new URL(`./scanWorker.${extension}`, import.meta.url);

export class ScanPool {
  private readonly size: number;
  private readonly timeoutMs: number;
  private readonly maxQueue: number;
  private readonly workerUrl: URL;
  private readonly idle: Worker[] = [];
  private readonly all = new Set<Worker>();
  private readonly queue: Task[] = [];
  private closed = false;

  constructor(options: ScanPoolOptions = {}) {
    this.size = options.size ?? 2;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.maxQueue = options.maxQueue ?? 20;
    this.workerUrl = options.workerUrl ?? DEFAULT_WORKER;
  }

  readonly scan: ScanService = (job) =>
    new Promise((resolve, reject) => {
      if (this.closed || this.queue.length >= this.maxQueue) {
        reject(new ScanError(503, "The scanner is busy. Please try again in a moment."));
        return;
      }
      this.queue.push({ job, resolve, reject });
      this.next();
    });

  /** Give the oldest waiting task to a free worker, starting one if there is room. */
  private next(): void {
    if (this.queue.length === 0) return;
    const worker = this.idle.pop() ?? (this.all.size < this.size ? this.start() : undefined);
    if (!worker) return; // all busy: run() calls next() again when one is done
    const task = this.queue.shift();
    if (task) this.run(worker, task);
  }

  private start(): Worker {
    // The memory limit makes a huge syntax tree fail its own scan instead of the whole process.
    const worker = new Worker(this.workerUrl, { resourceLimits: { maxOldGenerationSizeMb: 256 } });
    worker.unref(); // a waiting worker must not keep the process alive
    this.all.add(worker);
    return worker;
  }

  private run(worker: Worker, task: Task): void {
    const finish = (reusable: boolean, settle: () => void): void => {
      clearTimeout(timer);
      // Name the events: without a name this also removes Node's own internal listeners, and the
      // worker never delivers another message.
      for (const event of ["message", "error", "exit"]) worker.removeAllListeners(event);
      if (reusable && !this.closed) this.idle.push(worker);
      else {
        // Stopped or crashed: forget this thread; the next task starts a fresh one.
        this.all.delete(worker);
        worker.on("error", () => {});
        void worker.terminate();
      }
      settle();
      this.next();
    };
    const fail = (message: string): void =>
      finish(false, () => task.reject(new ScanError(422, message)));

    const timer = setTimeout(
      () => fail("This file is too complex to scan. Try a smaller part of it."),
      this.timeoutMs,
    );
    worker.once("message", (outcome: ScanOutcome) =>
      finish(true, () =>
        outcome.ok
          ? task.resolve({ result: outcome.result, secrets: outcome.secrets })
          : task.reject(
              new ScanError(422, "This doesn't look like valid JavaScript or TypeScript."),
            ),
      ),
    );
    worker.once("error", () => fail("This file could not be scanned."));
    worker.once("exit", () => fail("This file could not be scanned."));
    worker.postMessage(task.job);
  }

  /** Stop all threads (server shutdown, end of a test). Waiting requests get a 503. */
  async close(): Promise<void> {
    this.closed = true;
    for (const t of this.queue.splice(0)) t.reject(new ScanError(503, "Shutting down."));
    await Promise.all([...this.all].map((w) => w.terminate()));
  }
}
