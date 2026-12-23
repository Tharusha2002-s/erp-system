import "server-only";

import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";

type AuditEntry = {
  actorId: string | null;
  action: string; // e.g. "auth.login"
  entityType: string;
  entityId: string;
  reason?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  ipAddress?: string | null;
  userAgent?: string | null;
};

/**
 * Appends to the audit trail (FR-AUD-01). Pass a transaction client to make
 * the audit row part of the same atomic operation as the change it records.
 */
export async function writeAuditLog(
  entry: AuditEntry,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      reason: entry.reason,
      before: entry.before,
      after: entry.after,
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent?.slice(0, 512) ?? null,
    },
  });
}
