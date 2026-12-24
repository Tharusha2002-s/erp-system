import { PrismaPg } from "@prisma/adapter-pg";
import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";
import { PrismaClient } from "@/lib/generated/prisma/client";

/**
 * Builds a Prisma client on the pg driver adapter.
 *
 * Used by the app (through the server-only `lib/prisma.ts`) and by CLI
 * scripts (owner setup, seed, db checks), which cannot import `server-only`.
 *
 * DATABASE_SCHEMA is optional and defaults to "public". It exists so the
 * end-to-end tests can run against an isolated, disposable schema.
 */
export function createPrismaClient(
  connectionString: string | undefined = process.env.DATABASE_URL,
): PrismaClient {
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set.");
  }
  const schema = process.env.DATABASE_SCHEMA || undefined;
  const onVercel = Boolean(process.env.VERCEL);
  const pool = new Pool({
    connectionString,
    max: 10,
    // Opening a TLS connection to Neon costs ~0.5-1 s, a query on an open one
    // ~80 ms, so idle connections are kept for reuse: 5 minutes on a long-running
    // server; on Vercel only briefly, because a function instance is frozen
    // between requests and Neon closes connections that sit idle too long.
    idleTimeoutMillis: onVercel ? 10 * 1000 : 5 * 60 * 1000,
    keepAlive: true,
    // Start TCP keep-alive probes after 10 s of silence (the OS default can be
    // 2 hours), so a connection whose network path died is noticed quickly
    // instead of leaving a request hanging.
    keepAliveInitialDelayMillis: 10_000,
    // Fail with a clear error instead of hanging forever on a dead network.
    connectionTimeoutMillis: 30 * 1000,
  });
  // Neon can close an IDLE pooled connection (compute suspend, restarts). pg
  // removes that client and emits 'error' on the pool; without a listener
  // Node would treat it as an unhandled error. Log it; the pool reconnects.
  pool.on("error", (error) => {
    console.error("[db] an idle database connection was closed:", error.message);
  });
  // On Vercel: keep the function instance alive just long enough to close
  // idle connections before it is frozen, so a resumed instance never reuses
  // a connection Neon has already dropped ("Connection terminated unexpectedly").
  if (onVercel) attachDatabasePool(pool);

  // disposeExternalPool: prisma.$disconnect() closes this pool too (as when the
  // adapter owns its pool); otherwise CLI scripts would stay alive afterwards.
  const adapter = new PrismaPg(pool, { ...(schema ? { schema } : {}), disposeExternalPool: true });
  return new PrismaClient({
    adapter,
    // Prisma waits only 2 s by default for a connection to start a transaction.
    // Neon's free compute sleeps after a few idle minutes; waking it and opening
    // a TLS connection can take longer, so the first save after a quiet period
    // would fail ("Unable to start a transaction in the given time"). Calls that
    // set their own timeout keep it; maxWait comes from here.
    transactionOptions: { maxWait: 15_000, timeout: 30_000 },
  });
}
