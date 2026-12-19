import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { listRules, scan as coreScan } from "@shieldlint/core";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { ReportStore, SavedReport } from "../src/reports.js";
import { withoutDetails } from "../src/reportStore.js";
import { ScanPool, type ScanError } from "../src/scanPool.js";

const ORIGIN = "https://web.example";
const VULNERABLE = `const app = express();
app.get("/user", (req, res) => {
  db.query("SELECT * FROM my_table WHERE id = " + req.query.id);
});
app.use(helmet());
`;

const pool = new ScanPool();
afterAll(() => pool.close());

function memoryStore(): ReportStore & { rows: SavedReport[] } {
  const rows: SavedReport[] = [];
  return {
    rows,
    create(report) {
      const row = { ...report, id: `tz4a98xxat96iws9zmbrgj3${rows.length}`, createdAt: new Date() };
      rows.push(row);
      return Promise.resolve(row);
    },
    find: (id) => Promise.resolve(rows.find((r) => r.id === id) ?? null),
  };
}

// A new app per test, so each test starts with an unused rate limit.
let store: ReturnType<typeof memoryStore>;
let app: ReturnType<typeof createApp>;
beforeEach(() => {
  store = memoryStore();
  app = createApp({ scan: pool.scan, store, webOrigins: [ORIGIN], logLevel: "silent" });
});

describe("POST /api/scan", () => {
  it("returns the scanner's findings, counts and score", async () => {
    const res = await request(app).post("/api/scan").send({ code: VULNERABLE }).expect(200);
    expect(res.body.findings).toEqual(JSON.parse(JSON.stringify(coreScan(VULNERABLE))));
    expect(res.body.findings.map((f: { ruleId: string }) => f.ruleId)).toContain("SL004");
    expect(res.body).toMatchObject({
      score: 80,
      grade: "B",
      counts: { error: 1, warning: 1, info: 0 },
      incomplete: false,
      hasSecrets: false,
    });
    expect(res.body.secrets).toBeUndefined();
  });

  it("uses the file name to pick the language", async () => {
    const code = "const x = <string>y;";
    await request(app).post("/api/scan").send({ code, filename: "a.ts" }).expect(200);
    await request(app).post("/api/scan").send({ code, filename: "a.js" }).expect(422);
  });

  it("scans code with HTML and __proto__ in it unchanged", async () => {
    const code = `const t = "<script>alert(1)</script>";\nconst p = o.__proto__;\n${VULNERABLE}`;
    const res = await request(app).post("/api/scan").send({ code }).expect(200);
    const sl004 = res.body.findings.find((f: { ruleId: string }) => f.ruleId === "SL004");
    expect(sl004.range.start.line).toBe(4);
  });

  it("marks a file with a syntax error as incomplete instead of giving it a clean score", async () => {
    const half = await request(app)
      .post("/api/scan")
      .send({ code: `${VULNERABLE}app.get("/x", (` });
    expect(half.body.incomplete).toBe(true);
    const text = await request(app).post("/api/scan").send({ code: "SELECT * FROM users" });
    expect(text.body.incomplete).toBe(true);
    const none = await request(app).post("/api/scan").send({ code: "def f(x):\n  return x" });
    expect(none.status).toBe(422);
    expect(none.body.error.message).toMatch(/valid JavaScript/);
  });

  it.each([
    ["no code", {}],
    ["empty code", { code: "" }],
    ["code that isn't a string", { code: { $gt: "" } }],
    ["a path as file name", { code: "a", filename: "../../etc/passwd.js" }],
    ["another file type", { code: "a", filename: "a.py" }],
    ["a binary file", { code: "a\0b" }],
    ["more than 200 KB", { code: "a".repeat(200 * 1024 + 1) }],
    ["more than 200 KB in bytes", { code: "é".repeat(110 * 1024) }],
  ])("refuses %s", async (_name, body) => {
    await request(app).post("/api/scan").send(body).expect(400);
  });

  it("accepts 200 KB of code that gets much longer as JSON, and refuses huge bodies", async () => {
    const lines = '"\n'.repeat(100 * 1024);
    expect((await request(app).post("/api/scan").send({ code: lines })).status).not.toBe(413);
    await request(app)
      .post("/api/scan")
      .send({ code: "a".repeat(600 * 1024) })
      .expect(413);
  });

  it("returns at most 500 findings but counts all of them", async () => {
    const code = `app.get("/", (req, res) => {\n${"eval(req.query.a);\n".repeat(700)}});`;
    const res = await request(app).post("/api/scan").send({ code }).expect(200);
    expect(res.body.findings).toHaveLength(500);
    expect(res.body.counts.error).toBe(700);
    expect(res.body.score).toBe(75); // one rule: 15 + at most 10 for repeats
  });
});

describe("scan pool", () => {
  it("uses the same worker again and again", async () => {
    const small = new ScanPool({ size: 1 });
    try {
      for (let i = 0; i < 20; i++) {
        const code = i % 3 === 0 ? "def f(x):" : "eval(a)";
        const outcome = await small.scan({ code }).then(
          (r) => r.result.score,
          (e: ScanError) => e.status,
        );
        expect(outcome).toBe(i % 3 === 0 ? 422 : 100);
      }
    } finally {
      await small.close();
    }
  });

  it("stops a scan that takes too long and keeps working", async () => {
    const small = new ScanPool({ size: 1, timeoutMs: 1500 });
    const line = (i: number): string =>
      `const r${i}=express.Router();r${i}.post("/login",h);app.use(r${i});\n`;
    const code = `const app=express();\n${Array.from({ length: 2500 }, (_, i) => line(i)).join("")}`;
    try {
      const slow = createApp({ scan: small.scan, store, webOrigins: [ORIGIN], logLevel: "silent" });
      const res = await request(slow).post("/api/scan").send({ code });
      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/too complex/);
      await request(slow).post("/api/scan").send({ code: VULNERABLE }).expect(200);
    } finally {
      await small.close();
    }
  });

  it("refuses work when too many scans are waiting", async () => {
    const small = new ScanPool({ size: 1, maxQueue: 1 });
    try {
      const jobs = [1, 2, 3].map(() => small.scan({ code: VULNERABLE }));
      const results = await Promise.allSettled(jobs);
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "rejected"]);
      expect(results[2]).toMatchObject({ reason: { status: 503 } });
    } finally {
      await small.close();
    }
  });
});

describe("reports", () => {
  it("saves a report without the code and returns it by id", async () => {
    const post = await request(app).post("/api/reports").send({ code: VULNERABLE }).expect(201);
    expect(post.body).toEqual({ id: expect.any(String), codeSaved: false });

    const saved = JSON.stringify(store.rows);
    expect(store.rows[0]?.code).toBeNull();
    expect(saved).not.toContain("my_table");
    expect(saved).not.toContain("app.use(helmet())"); // the SL010 fix quotes this line
    expect(saved).not.toContain("req.query.id"); // the SL004 choices quote this

    const { body } = await request(app).get(`/api/reports/${post.body.id}`).expect(200);
    expect(body).toMatchObject({
      id: post.body.id,
      score: 80,
      grade: "B",
      code: null,
      incomplete: false,
    });
    expect(body.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.findings).toEqual(
      coreScan(VULNERABLE).map(({ fix: _fix, choices: _choices, ...f }) =>
        JSON.parse(JSON.stringify(f)),
      ),
    );
  });

  it("stores the code only when the user asks for it", async () => {
    const post = await request(app)
      .post("/api/reports")
      .send({ code: VULNERABLE, saveCode: true })
      .expect(201);
    const { body } = await request(app).get(`/api/reports/${post.body.id}`).expect(200);
    expect(body.code).toBe(VULNERABLE);
    expect(body.findings).toEqual(JSON.parse(JSON.stringify(coreScan(VULNERABLE))));
  });

  it("never saves code that contains a secret, and masks the secret in the findings", async () => {
    // The disable comment hides the warning, but must not be a way around this.
    const code = `// shieldlint-disable-next-line SL003
const apiKey = "abcd1234efgh";
const dbPassword = "hunter2";
app.get("/", (req, res) => { res.cookie("abcd1234efgh", "x"); res.cookie("hunter2", "y"); });`;
    const scanned = await request(app).post("/api/scan").send({ code }).expect(200);
    expect(scanned.body.hasSecrets).toBe(true);

    const post = await request(app).post("/api/reports").send({ code, saveCode: true }).expect(201);
    expect(post.body.codeSaved).toBe(false);
    const { text, body } = await request(app).get(`/api/reports/${post.body.id}`).expect(200);
    expect(body.code).toBeNull();
    for (const stored of [text, JSON.stringify(store.rows)]) {
      expect(stored).not.toContain("abcd1234efgh");
      expect(stored).not.toContain("hunter2");
      expect(stored).toContain("abcd****");
    }
  });

  it("ignores findings and scores sent by the client", async () => {
    await request(app)
      .post("/api/reports")
      .send({ code: VULNERABLE, score: 100, findings: [], codeHash: "x", id: "mine" })
      .expect(201);
    expect(store.rows[0]).toMatchObject({ score: 80 });
    expect(store.rows[0]?.id).not.toBe("mine");
  });

  it("answers 404 for an unknown id and 400 for something that isn't an id", async () => {
    await request(app).get("/api/reports/tz4a98xxat96iws9zmbrgj39").expect(404);
    await request(app).get("/api/reports/..%2F..%2Fetc").expect(400);
  });

  it("hides database errors from the client", async () => {
    store.create = () => Promise.reject(new Error("password authentication failed for user x"));
    const old = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const strict = createApp({
        scan: pool.scan,
        store,
        webOrigins: [ORIGIN],
        logLevel: "silent",
      });
      const res = await request(strict).post("/api/reports").send({ code: VULNERABLE });
      expect(res.status).toBe(500);
      expect(res.text).not.toContain("password");
    } finally {
      process.env.NODE_ENV = old;
    }
  });
});

describe("GET /api/rules", () => {
  it("lists every rule with its documentation", async () => {
    const { body } = await request(app).get("/api/rules").expect(200);
    expect(body.rules).toEqual(JSON.parse(JSON.stringify(listRules())));
    expect(body.rules).toHaveLength(15);
  });
});

describe("protection by websec-kit", () => {
  it("sends security headers and JSON errors", async () => {
    const res = await request(app).get("/nothing").expect(404);
    expect(res.headers["content-security-policy"]).toBeDefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("allows only the listed origins", async () => {
    const ok = await request(app).get("/api/rules").set("Origin", ORIGIN);
    expect(ok.headers["access-control-allow-origin"]).toBe(ORIGIN);
    const other = await request(app).get("/api/rules").set("Origin", "https://evil.example");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("limits requests per client, but not health checks", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 101; i++) statuses.push((await request(app).get("/api/rules")).status);
    expect(statuses.slice(0, 100).every((s) => s === 200)).toBe(true);
    expect(statuses[100]).toBe(429);
    await request(app).get("/api/health").expect(200);
  });

  it("has no ShieldLint findings in its own source", () => {
    const dir = path.join(import.meta.dirname, "../src");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const findings = coreScan(readFileSync(path.join(dir, file), "utf8"), { filename: file });
      expect(
        findings.map((f) => `${file}:${f.range.start.line + 1} ${f.ruleId} ${f.message}`),
      ).toEqual([]);
    }
  });
});

describe("logging", () => {
  it("never writes submitted code to the log", async () => {
    let log = "";
    const logger = pino({ level: "trace" }, { write: (line: string) => (log += line) });
    const marker = "my_private_marker";
    const code = `const ${marker} = 1;\nconst apiKey = "${marker}";`;
    const strictStore = { ...store, create: () => withoutDetails(new Error(code)) as never };
    for (const s of [store, strictStore]) {
      const logged = createApp({ scan: pool.scan, store: s, webOrigins: [ORIGIN], logger });
      const post = (path: string, body: object): request.Test =>
        request(logged).post(path).send(body);
      await post("/api/scan", { code }).expect(200);
      await post("/api/scan", { code: `def ${marker}(x):` }).expect(422);
      await post("/api/scan", { code, filename: `../${marker}` }).expect(400);
      await post("/api/scan", { code, filename: 5, [marker]: marker }).expect(400);
      await post("/api/reports", { code, saveCode: true }).expect(s === store ? 201 : 500);
      // Node's JSON error message quotes the text it could not read.
      await request(logged)
        .post("/api/scan")
        .set("Content-Type", "application/json")
        .send(`{"code": ${marker}`)
        .expect(400);
      await post("/api/scan", { code: marker.repeat(40_000) }).expect(413);
    }
    expect(log).toContain("/api/reports"); // the log does work
    expect(log).toContain("Database error");
    expect(log).not.toContain(marker);
  });
});

describe("loadConfig", () => {
  const env = {
    DATABASE_URL: "postgresql://u:hunter2@h/db",
    WEB_ORIGINS: `${ORIGIN}, http://x:5173`,
  };

  it("reads the environment", () => {
    expect(loadConfig(env)).toEqual({
      databaseUrl: env.DATABASE_URL,
      webOrigins: [ORIGIN, "http://x:5173"],
      port: 4000,
      trustProxy: 0,
    });
  });

  it("refuses missing values and an open CORS list, without printing secrets", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL[^]*WEB_ORIGINS/);
    expect(() => loadConfig({ ...env, WEB_ORIGINS: "*" })).toThrow(/WEB_ORIGINS/);
    expect(() => loadConfig({ ...env, DATABASE_URL: "mysql://u:hunter2@h" })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("hunter2") }),
    );
  });
});
