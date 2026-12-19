/**
 * `npm run dogfood`: scans our own API with ShieldLint and fails on any error or warning.
 * Needs a built core (`npm run build`). Info findings are printed but don't fail: they are hints.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { scan } from "@shieldlint/core";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "apps/api/src");
const files = (await readdir(src, { recursive: true })).filter(
  (f) => /\.[cm]?[jt]sx?$/.test(f) && !f.startsWith("generated"), // generated: the Prisma client
);
if (files.length === 0) throw new Error(`No source files found in ${src}`);

let problems = 0;
for (const file of files) {
  const full = path.join(src, file);
  for (const f of scan(await readFile(full, "utf8"), { filename: full })) {
    if (f.severity !== "info") problems++;
    const name = path.relative(root, full).replaceAll("\\", "/");
    console.log(`${name}:${f.range.start.line + 1}  ${f.severity}  ${f.ruleId}  ${f.message}`);
  }
}
console.log(`ShieldLint scanned ${files.length} API files: ${problems} errors or warnings.`);
process.exitCode = problems > 0 ? 1 : 0;
