/**
 * Read-only database health check: connectivity, migration state, table
 * count and reference data. Never writes.
 *
 *   npm run db:check
 */
import "./lib/env";

import { createPrismaClient } from "@/lib/db/create-client";

const prisma = createPrismaClient();
const schema = process.env.DATABASE_SCHEMA || "public";

async function main() {
  let failed = false;
  const check = (label: string, ok: boolean, detail: string) => {
    if (!ok) failed = true;
    console.log(`${ok ? "OK  " : "FAIL"}  ${label.padEnd(22)} ${detail}`);
  };

  const [info] = await prisma.$queryRaw<{ db: string; version: string }[]>`
    select current_database() as db, current_setting('server_version') as version`;
  check("connection", true, `database "${info.db}", PostgreSQL ${info.version}, schema "${schema}"`);

  const migrations = await prisma.$queryRawUnsafe<
    { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[]
  >(`select migration_name, finished_at, rolled_back_at from "${schema}"._prisma_migrations order by started_at`);
  const pending = migrations.filter((m) => !m.finished_at || m.rolled_back_at);
  check(
    "migrations",
    migrations.length > 0 && pending.length === 0,
    `${migrations.length} applied${pending.length ? `, ${pending.length} failed/rolled back` : ""}: ${migrations.map((m) => m.migration_name).join(", ")}`,
  );

  const [{ count }] = await prisma.$queryRaw<{ count: number }[]>`
    select count(*)::int as count from information_schema.tables
    where table_schema = ${schema} and table_name <> '_prisma_migrations'`;
  check("tables", count === 30, `${count} of 30 expected`);

  const [units, series, owners] = await Promise.all([
    prisma.unit.count(),
    prisma.documentNumberSeries.count(),
    prisma.user.count(),
  ]);
  check("reference data", units >= 4 && series === 9, `${units} units, ${series} numbering series (run \`npx prisma db seed\` if missing)`);
  // Informational only: a fresh database legitimately has no owner yet.
  console.log(
    `${owners === 1 ? "OK  " : "WARN"}  ${"owner account".padEnd(22)} ${owners === 0 ? "none yet: run `npm run owner:create`" : `${owners} account(s)`}`,
  );

  if (failed) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error("FAIL  database check:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
