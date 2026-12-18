import { defineConfig } from "vitest/config";

// Performance benchmark, run on its own (`npm run bench`) so parallel test workers don't skew timings.
export default defineConfig({
  test: { include: ["test/**/*.bench.ts"], fileParallelism: false },
});
