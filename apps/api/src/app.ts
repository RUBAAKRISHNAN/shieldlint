/** The HTTP API. Takes its database and scanner as arguments, so tests can pass their own. */
import express, { type Express } from "express";
import { listRules } from "@shieldlint/core";
import { websec, type WebsecUserConfig } from "websec-kit";
import * as z from "zod";
import { toNewReport, toResponse, type ReportStore } from "./reports.js";
import type { ScanService } from "./scanPool.js";

const MAX_CODE_BYTES = 200 * 1024;

const scanFields = {
  code: z
    .string()
    .min(1, "Paste some code first")
    .refine((s) => Buffer.byteLength(s) <= MAX_CODE_BYTES, "The code is larger than 200 KB")
    // Binary files, and text PostgreSQL could not store.
    .refine((s) => !/\0|\p{Surrogate}/u.test(s), "This is not a text file"),
  // Only a name, never a path. It decides how the code is parsed (.ts, .jsx, ...).
  filename: z
    .string()
    .max(255)
    .regex(/^[^/\\]+\.[cm]?[jt]sx?$/i, "Use a .js or .ts file name")
    .optional(),
};
const scanBody = z.object(scanFields);
const reportBody = z.object({ ...scanFields, saveCode: z.boolean().default(false) });
const reportParams = z.object({ id: z.cuid2() });

export interface AppOptions {
  scan: ScanService;
  store: ReportStore;
  webOrigins: string[];
  trustProxy?: number;
  logLevel?: "info" | "silent";
  /** Where logs go; standard output by default. Tests use it to read the log. */
  logger?: NonNullable<WebsecUserConfig["logging"]>["logger"];
}

function securityConfig(options: AppOptions): WebsecUserConfig {
  return {
    cors: { origins: options.webOrigins, methods: ["GET", "POST"] },
    trustProxy: options.trustProxy ? options.trustProxy : false,
    // Request logs hold method, URL, status and time. websec-kit doesn't log bodies, so submitted
    // code stays out of the log; a test checks this.
    logging: {
      level: options.logLevel ?? "info",
      ...(options.logger ? { logger: options.logger } : {}),
    },
    // The hosting platform polls the health check; that must not use up anybody's limit.
    rateLimit: { global: { skip: (req) => req.url === "/api/health" } },
    // 200 KB of code grows when it is written as JSON: every quote and line break is escaped.
    bodyLimit: { json: "450kb" },
    // The body *is* source code. Cleaning HTML out of it would change what we scan. It is only
    // ever sent back as JSON, and the web app renders it as text.
    sanitize: { html: { enabled: false } },
    // No cookies, sessions or logins: there is nothing a forged request could abuse, so CSRF
    // protection and its secrets are not needed. Turn both on if accounts are ever added.
    csrf: { enabled: false },
    env: { requiredSecrets: [] },
  };
}

export function createApp(options: AppOptions): Express {
  const { scan, store } = options;
  const app = express();
  const security = websec(securityConfig(options));
  app.use(security);

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/rules", (_req, res) => {
    res.json({ rules: listRules() });
  });

  app.post("/api/scan", security.validate({ body: scanBody }), async (req, res) => {
    const { result } = await scan(req.body as z.infer<typeof scanBody>);
    res.json(result);
  });

  // The server scans the code itself instead of accepting findings from the client. Otherwise
  // anybody could publish a made-up report under our name.
  app.post("/api/reports", security.validate({ body: reportBody }), async (req, res) => {
    const { saveCode, ...job } = req.body as z.infer<typeof reportBody>;
    const report = toNewReport(job.code, await scan(job), saveCode);
    const { id } = await store.create(report);
    // codeSaved is false, although the user asked for it, when the code contains a secret.
    res.status(201).json({ id, codeSaved: report.code !== null });
  });

  app.get(
    "/api/reports/:id",
    security.validate({ params: reportParams }),
    async (req, res, next) => {
      const report = await store.find(String(req.params.id));
      if (!report) return next(); // answered by notFound()
      res.json(toResponse(report));
    },
  );

  app.use(security.notFound());
  app.use(security.errorHandler());
  return app;
}
