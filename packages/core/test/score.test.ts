import { describe, expect, it } from "vitest";
import { countBySeverity, scan, scoreOf } from "../src/index.js";

describe("score", () => {
  it("is 100 for clean code and never below 0", () => {
    expect(scoreOf({ error: 0, warning: 0, info: 0 })).toBe(100);
    expect(scoreOf({ error: 1, warning: 2, info: 3 })).toBe(72);
    expect(scoreOf({ error: 50, warning: 0, info: 0 })).toBe(0);
  });

  it("counts findings by severity", () => {
    const code = `const app = express();\napp.use(express.json());\nconst apiKey = "abcd1234efgh";`;
    expect(countBySeverity(scan(code))).toEqual({ error: 1, warning: 1, info: 1 });
  });
});
