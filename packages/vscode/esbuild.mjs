// Bundles the extension (and, with --tests, the integration tests) into CommonJS for VS Code.
// @shieldlint/core is bundled from its TypeScript source via the "source" export condition.
import * as esbuild from "esbuild";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");
const tests = process.argv.includes("--tests");

/** @type {import("esbuild").BuildOptions} */
const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  conditions: ["source"],
  sourcemap: !production,
  minify: production,
  external: ["vscode"],
  logLevel: "info",
};

const builds = [{ ...common, entryPoints: ["src/extension.ts"], outfile: "dist/extension.js" }];
if (tests) {
  builds.push({
    ...common,
    entryPoints: [
      "src/test/runTest.ts",
      "src/test/suite/index.ts",
      "src/test/suite/extension.test.ts",
      "src/test/suite/phase4.test.ts",
    ],
    outdir: "out/test",
    outbase: "src/test",
    external: ["vscode", "mocha", "@vscode/test-electron"],
  });
}

if (watch) {
  for (const b of builds) await (await esbuild.context(b)).watch();
} else {
  await Promise.all(builds.map((b) => esbuild.build(b)));
}
