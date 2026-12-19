/**
 * The real database code against a real PostgreSQL. Needs TEST_DATABASE_URL, an *empty throwaway*
 * database with the migrations applied; skipped when it isn't set. See the README in this folder's
 * parent for the commands.
 */
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createDatabaseStore } from "../src/reportStore.js";
import { ScanPool } from "../src/scanPool.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PostgreSQL", () => {
  const store = createDatabaseStore(url ?? "");
  const pool = new ScanPool({ size: 1 });
  const app = createApp({
    scan: pool.scan,
    store,
    webOrigins: ["https://web.example"],
    logLevel: "silent",
  });
  afterAll(() => Promise.all([store.close(), pool.close()]));

  it("saves and loads a report", async () => {
    const code = `// ${randomUUID()} é 😀\nexports.a = (req, res) => { res.cookie("a", "b"); };\n`;
    const post = await request(app).post("/api/reports").send({ code, saveCode: true });
    expect(post.status).toBe(201);
    const { body } = await request(app).get(`/api/reports/${post.body.id}`).expect(200);
    expect(body).toMatchObject({
      code,
      score: 95,
      grade: "A",
      counts: { error: 0, warning: 1, info: 0 },
    });
    expect(body.findings[0]).toMatchObject({ ruleId: "SL011", fix: { title: expect.any(String) } });
    expect(Date.now() - Date.parse(body.createdAt)).toBeLessThan(60_000);
  });

  it("stores no code by default", async () => {
    const post = await request(app).post("/api/reports").send({ code: "eval(a)" });
    expect((await store.find(post.body.id))?.code).toBeNull();
  });

  it("survives characters PostgreSQL can't store inside JSON", async () => {
    const code = String.raw`const app = express(); app.use(helmet()); app.post("/login/\u0000\ud800", h);`;
    const post = await request(app).post("/api/reports").send({ code, saveCode: true });
    expect(post.status).toBe(201);
    const { body } = await request(app).get(`/api/reports/${post.body.id}`).expect(200);
    expect(body.code).toBe(code);
    expect(body.findings[0].ruleId).toBe("SL002");
  });

  it("answers 404 for an id that doesn't exist", async () => {
    await request(app).get("/api/reports/tz4a98xxat96iws9zmbrgj39").expect(404);
  });
});
