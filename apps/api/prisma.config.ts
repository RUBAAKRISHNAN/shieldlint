/** Configuration of the Prisma command line (generate, migrate). The app itself doesn't read it. */
import { defineConfig } from "prisma/config";

try {
  process.loadEnvFile(); // .env in this folder, for local work
} catch {
  // No .env file: the variables come from the environment (CI, Render).
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Empty is fine for `prisma generate`, which never connects.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
