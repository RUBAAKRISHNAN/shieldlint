import { describe, expect, it } from "vitest";
import { scan } from "../src/index.js";

/** Build a realistic ~1,000-line Express file. */
function bigFile(lines = 1000): string {
  const out = [
    `const express = require("express");`,
    `const app = express();`,
    `app.use(express.json());`,
  ];
  let i = 0;
  while (out.length < lines) {
    out.push(
      `app.get("/items/${i}/:id", async (req, res) => {`,
      `  const { id } = req.params;`,
      `  const q = req.query.q || "";`,
      `  const rows = await db.query("SELECT * FROM t WHERE id = $1 AND q = $2", [id, q]);`,
      `  if (!rows.length) return res.status(404).json({ error: "not found" });`,
      `  res.json(rows.map((r) => ({ ...r, n: ${i} })));`,
      `});`,
    );
    i++;
  }
  return out.join("\n");
}

describe("performance", () => {
  it("scans a 1,000-line file in well under 50 ms (median of 10 runs)", () => {
    const code = bigFile();
    expect(code.split("\n").length).toBeGreaterThanOrEqual(1000);
    scan(code); // warm up the JIT
    const times: number[] = [];
    for (let k = 0; k < 10; k++) {
      const t0 = performance.now();
      scan(code);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[5]!;
    console.log(`1,000-line scan: median ${median.toFixed(1)} ms`);
    expect(median).toBeLessThan(50);
  });
});
