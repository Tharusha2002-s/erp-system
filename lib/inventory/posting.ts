import "server-only";

import { sqlTable } from "@/lib/db/sql";
import { Prisma } from "@/lib/generated/prisma/client";
import type { StockMovementType } from "@/lib/generated/prisma/enums";
import { toDbDate } from "@/lib/time";

/**
 * Stock posting primitives. EVERY change to a batch's remaining quantity goes
 * through moveStock(), inside the caller's transaction, so the batch row and
 * its stock_movements ledger row are written atomically (FR-STK-06).
 *
 * Concurrency: a decrease is one conditional UPDATE
 *   ... SET remaining = remaining - q WHERE id = :batch AND status = 'ACTIVE' AND remaining >= q
 * PostgreSQL row-locks the batch for the rest of the transaction, so two
 * requests can never consume the same stock (SRS 3.2, FR-STK-04); the loser
 * gets InsufficientStockError. The CHECK remaining_quantity >= 0 backs it up.
 *
 * Stage 8 (deliveries) calls moveStock() with DELIVERY_OUT for the batch the
 * owner selected, and DELIVERY_REVERSAL to return it when a delivery is voided.
 */

type Tx = Prisma.TransactionClient;

export class InventoryRuleError extends Error {}

export class InsufficientStockError extends InventoryRuleError {
  constructor(
    public batchNumber: string,
    public available: Prisma.Decimal,
  ) {
    super(`Only ${available.toString()} left in batch ${batchNumber}.`);
  }
}

type Source = { grnLineId: string } | { deliveryLineId: string } | { stockAdjustmentId: string };

export type StockMove = {
  batchId: string;
  /** Signed quantity: negative takes stock out of the batch. Never 0. */
  change: Prisma.Decimal;
  type: StockMovementType;
  source: Source;
  /** Business day of the movement (YYYY-MM-DD, business time zone). */
  day: string;
  reason: string;
  userId: string;
};

/**
 * Applies a signed quantity to an ACTIVE batch and appends the matching
 * movement (balance_after = the batch's new remaining quantity).
 * Returns the remaining quantity before and after.
 */
export async function moveStock(tx: Tx, move: StockMove): Promise<{ before: Prisma.Decimal; after: Prisma.Decimal; productId: string }> {
  if (move.change.isZero()) throw new Error("A stock movement can't be zero.");
  const amount = move.change.abs().toString();

  const rows = move.change.isNegative()
    ? await tx.$queryRaw<{ remaining_quantity: unknown; product_id: string }[]>`
        UPDATE ${sqlTable("stock_batches")}
        SET remaining_quantity = remaining_quantity - ${amount}::numeric, updated_at = now()
        WHERE id = ${move.batchId}::uuid AND status = 'ACTIVE' AND remaining_quantity >= ${amount}::numeric
        RETURNING remaining_quantity, product_id`
    : await tx.$queryRaw<{ remaining_quantity: unknown; product_id: string }[]>`
        UPDATE ${sqlTable("stock_batches")}
        SET remaining_quantity = remaining_quantity + ${amount}::numeric, updated_at = now()
        WHERE id = ${move.batchId}::uuid AND status = 'ACTIVE'
        RETURNING remaining_quantity, product_id`;

  if (rows.length === 0) {
    const batch = await tx.stockBatch.findUnique({ where: { id: move.batchId }, select: { batchNumber: true, status: true, remainingQuantity: true } });
    if (!batch) throw new InventoryRuleError("This batch no longer exists.");
    if (batch.status !== "ACTIVE") throw new InventoryRuleError(`Batch ${batch.batchNumber} has no received stock to change.`);
    throw new InsufficientStockError(batch.batchNumber, batch.remainingQuantity);
  }

  const after = new Prisma.Decimal(String(rows[0].remaining_quantity));
  await tx.stockMovement.create({
    data: {
      batchId: move.batchId,
      productId: rows[0].product_id,
      movementType: move.type,
      quantityChange: move.change,
      balanceAfter: after,
      movementDate: toDbDate(move.day),
      ...move.source,
      reason: move.reason.slice(0, 500),
      createdById: move.userId,
    },
  });
  return { before: after.minus(move.change), after, productId: rows[0].product_id };
}

/** Takes the batch row lock first (FOR UPDATE), for actions that must read before deciding. */
export async function lockBatch(tx: Tx, batchId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM ${sqlTable("stock_batches")} WHERE id = ${batchId}::uuid FOR UPDATE`;
  return rows.length === 1;
}
