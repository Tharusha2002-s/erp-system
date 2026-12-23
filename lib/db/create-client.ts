import { PrismaPg } from "@prisma/adapter-pg";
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
  const adapter = new PrismaPg(
    {
      connectionString,
      max: 10,
      // Opening a TLS connection to Neon costs ~0.5-1 s (and occasionally far
      // more on slow networks/VPNs), while a query on an open connection costs
      // ~80 ms. pg's default closes idle connections after 10 s, so keep them
      // for 5 minutes instead; Neon's pooler handles idle clients cheaply.
      idleTimeoutMillis: 5 * 60 * 1000,
      keepAlive: true,
      // Fail with a clear error instead of hanging forever on a dead network.
      connectionTimeoutMillis: 30 * 1000,
    },
    schema ? { schema } : undefined,
  );
  return new PrismaClient({ adapter });
}
