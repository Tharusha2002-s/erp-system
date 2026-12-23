import "server-only";

import { sqlTable } from "@/lib/db/sql";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { DocumentType } from "@/lib/generated/prisma/enums";

/**
 * Server-generated document numbers (SRS 3.2), e.g. PUR-2026-000001.
 *
 * The counter is incremented with a single INSERT ... ON CONFLICT DO UPDATE
 * ... RETURNING, which takes a row lock, so concurrent transactions can never
 * receive the same number. Call it inside the transaction that creates the
 * document; if that transaction rolls back, the number is not consumed.
 */
export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  documentType: DocumentType,
  businessDay: string, // YYYY-MM-DD in the business time zone
): Promise<string> {
  const series = await tx.documentNumberSeries.findUnique({
    where: { documentType },
    select: { id: true, prefix: true, resetPolicy: true, padLength: true },
  });
  if (!series) {
    throw new Error(`Document numbering for ${documentType} isn't configured. Run \`npx prisma db seed\`.`);
  }

  const periodKey =
    series.resetPolicy === "YEARLY" ? businessDay.slice(0, 4) : series.resetPolicy === "MONTHLY" ? businessDay.slice(0, 7) : "ALL";

  const [row] = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO ${sqlTable("document_number_counters")} AS c (id, series_id, period_key, last_value, updated_at)
    VALUES (gen_random_uuid(), ${series.id}::uuid, ${periodKey}, 1, now())
    ON CONFLICT (series_id, period_key)
    DO UPDATE SET last_value = c.last_value + 1, updated_at = now()
    RETURNING c.last_value`;

  const sequence = String(row.last_value).padStart(series.padLength, "0");
  const period = periodKey === "ALL" ? "" : `-${periodKey.replace("-", "")}`;
  return `${series.prefix}${period}-${sequence}`;
}
