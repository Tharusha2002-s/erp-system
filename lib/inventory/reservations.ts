import "server-only";

import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Stock reserved by orders waiting for delivery (T135, owner's decision
 * 2 Jan 2027). Collecting an order does not take stock: its current lines
 * reserve the quantities in their batches until the delivery is completed
 * (then the stock is taken) or the order is cancelled (the reservation ends).
 * A batch's stock that can still be sold or adjusted away is its remaining
 * quantity less what pending orders reserve.
 *
 * Callers that decide on it lock the batch rows first (FOR UPDATE), as every
 * order, edit, delivery, adjustment and GRN void does, so reservations can't
 * oversell a batch.
 */

type Db = Prisma.TransactionClient | typeof prisma;
const ZERO = new Prisma.Decimal(0);

/** Lines of posted orders still waiting for delivery (their current revision). */
const PENDING_LINE = (exceptDeliveryId?: string): Prisma.DeliveryLineWhereInput => ({
  replacedAt: null,
  delivery: { status: "POSTED", fulfilmentStatus: "PENDING_DELIVERY", ...(exceptDeliveryId ? { id: { not: exceptDeliveryId } } : {}) },
});

/** Reserved quantity per batch (batches with none are absent). `exceptDeliveryId`: leave that order out (it is being edited). */
export async function reservedByBatch(db: Db, batchIds: string[], exceptDeliveryId?: string): Promise<Map<string, Prisma.Decimal>> {
  if (batchIds.length === 0) return new Map();
  const rows = await db.deliveryLine.groupBy({
    by: ["batchId"],
    where: { batchId: { in: batchIds }, ...PENDING_LINE(exceptDeliveryId) },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [r.batchId, r._sum.quantity ?? ZERO]));
}

/** Reserved quantity per product, over all its batches. */
export async function reservedByProduct(db: Db, productIds: string[]): Promise<Map<string, Prisma.Decimal>> {
  if (productIds.length === 0) return new Map();
  const rows = await db.deliveryLine.groupBy({
    by: ["productId"],
    where: { productId: { in: productIds }, ...PENDING_LINE() },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [r.productId, r._sum.quantity ?? ZERO]));
}

/** The pending orders reserving stock in a batch (their order numbers), for messages. */
export async function reservingOrders(db: Db, batchId: string): Promise<string[]> {
  const rows = await db.delivery.findMany({
    where: { status: "POSTED", fulfilmentStatus: "PENDING_DELIVERY", lines: { some: { batchId, replacedAt: null } } },
    orderBy: { createdAt: "asc" },
    select: { orderNumber: true, invoiceNumber: true },
    take: 10,
  });
  return rows.map((r) => r.orderNumber ?? r.invoiceNumber);
}
