/** Reports in PostgreSQL, through Prisma. */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "./generated/prisma/client.js";
import type { ReportStore, StoredFindings } from "./reports.js";

export interface DatabaseStore extends ReportStore {
  close(): Promise<void>;
}

export function createDatabaseStore(databaseUrl: string): DatabaseStore {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  return {
    create: ({ findings, ...report }) =>
      prisma.report
        .create({
          data: { ...report, findings: findings as unknown as Prisma.InputJsonObject },
          select: { id: true, createdAt: true },
        })
        .catch(withoutDetails),
    async find(id) {
      const row = await prisma.report.findUnique({ where: { id } }).catch(withoutDetails);
      // Only toNewReport() writes this column, so its shape is known.
      return row && { ...row, findings: row.findings as unknown as StoredFindings };
    },
    close: () => prisma.$disconnect(),
  };
}

/**
 * Prisma's error messages can quote the whole query, including the code being saved, and unexpected
 * errors are written to the log. Keep only the error's type and code.
 */
export function withoutDetails(error: unknown): never {
  const { name, code } = error as { name?: unknown; code?: unknown };
  throw new Error(`Database error (${String(name)}${code ? ` ${String(code)}` : ""})`);
}
