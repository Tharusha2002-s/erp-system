import "server-only";

import { PrismaClient } from "@/lib/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";

// Server-only Prisma client. The `server-only` import makes the build fail if
// this module is ever pulled into a Client Component, so the database URL can
// never reach the browser or the Android APK bundle.

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  /** The PrismaClient class the cached instance was created from. */
  prismaClass?: typeof PrismaClient;
};

/**
 * In development one client is reused across hot reloads (avoids opening a
 * new connection pool on every edit). But after `prisma generate` (e.g. a
 * migration adds an enum value) the reloaded code imports a NEW PrismaClient
 * class while the cached instance still validates queries against the OLD
 * schema ("Invalid value ... Expected RecordStatus"). So the cache is tied to
 * the class it came from: a regenerated client replaces the stale instance.
 */
function getPrismaClient(): PrismaClient {
  const cached = globalForPrisma.prisma;
  if (cached && globalForPrisma.prismaClass === PrismaClient) return cached;

  if (cached) {
    console.info("[prisma] Prisma Client was regenerated; replacing the stale client.");
    void cached.$disconnect().catch(() => undefined);
  }

  // Pooled Neon connection (DATABASE_URL) for application traffic.
  const client = createPrismaClient();
  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.prisma = client;
    globalForPrisma.prismaClass = PrismaClient;
  }
  return client;
}

export const prisma = getPrismaClient();
