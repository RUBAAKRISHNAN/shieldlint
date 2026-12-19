// Bundles the extension (and, with --tests, the integration tests) into CommonJS for VS Code.
// @shieldlint/core is bundled from its TypeScript source via the "source" export condition.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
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
  const [extension] = await Promise.all(builds.map((b) => esbuild.build({ ...b, metafile: true })));
  if (production) writeThirdPartyLicenses(extension.metafile);
}

/** The bundle contains other people's code; their licenses ask for the license text to come along. */
function writeThirdPartyLicenses(metafile) {
  const folders = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const folder = /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(input)?.[0];
    if (folder) folders.add(folder);
  }
  const texts = [...folders].sort().map((folder) => {
    const { name, version, license } = JSON.parse(
      readFileSync(path.join(folder, "package.json"), "utf8"),
    );
    const file = readdirSync(folder).find((f) => /^licen[sc]e/i.test(f));
    if (!file) throw new Error(`${name} has no license file`);
    const text = readFileSync(path.join(folder, file), "utf8").trim();
    return `${name} ${version} (${license})\n\n${text}\n`;
  });
  writeFileSync("dist/THIRD_PARTY_LICENSES.txt", texts.join(`\n${"-".repeat(80)}\n\n`));
}
