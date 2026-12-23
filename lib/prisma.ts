import "server-only";

import type { PrismaClient } from "@/lib/generated/prisma/client";
import { createPrismaClient } from "@/lib/db/create-client";

// Server-only Prisma client. The `server-only` import makes the build fail if
// this module is ever pulled into a Client Component, so the database URL can
// never reach the browser or the Android APK bundle.

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

// Pooled Neon connection (DATABASE_URL) for application traffic.
export const prisma = globalForPrisma.prisma ?? createPrismaClient();

// Reuse one client across hot reloads in development.
if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
