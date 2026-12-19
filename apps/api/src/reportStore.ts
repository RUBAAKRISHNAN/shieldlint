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
      prisma.report.create({
        data: { ...report, findings: findings as unknown as Prisma.InputJsonObject },
        select: { id: true, createdAt: true },
      }),
    async find(id) {
      const row = await prisma.report.findUnique({ where: { id } });
      // Only toNewReport() writes this column, so its shape is known.
      return row && { ...row, findings: row.findings as unknown as StoredFindings };
    },
    close: () => prisma.$disconnect(),
  };
}
