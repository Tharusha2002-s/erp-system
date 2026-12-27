import "server-only";

import { nextDocumentNumber } from "@/lib/document-numbers";
import { Prisma } from "@/lib/generated/prisma/client";
import type { PaymentMethod, PaymentStatus } from "@/lib/generated/prisma/enums";
import { toDbDate } from "@/lib/time";
import { deriveReceiptStatus } from "./rules";

/**
 * Database side effects of the purchase workflow. Every function takes the
 * caller's transaction client, so a purchase, its lines, batches, payment and
 * cashbook entry are written atomically (FR-PUR-07) or not at all.
 */

type Tx = Prisma.TransactionClient;

export function paymentStatusFor(total: Prisma.Decimal, paid: Prisma.Decimal, adjusted: Prisma.Decimal): PaymentStatus {
  const settled = paid.plus(adjusted);
  if (settled.greaterThanOrEqualTo(total)) return "PAID";
  return settled.greaterThan(0) ? "PARTIALLY_PAID" : "UNPAID";
}

/**
 * One batch per purchase line (FR-PUR-05/06), created EMPTY: quantity enters
 * only when a GRN accepts goods (decision D1), so ordering never changes stock.
 */
export async function createPendingBatches(tx: Tx, purchaseId: string, supplierId: string, businessDay: string): Promise<void> {
  const lines = await tx.purchaseLine.findMany({
    where: { purchaseId },
    orderBy: { lineNo: "asc" },
    select: { id: true, productId: true, unitCost: true, recommendedUnitPrice: true, recommendedRetailPrice: true },
  });
  for (const line of lines) {
    await tx.stockBatch.create({
      data: {
        batchNumber: await nextDocumentNumber(tx, "BATCH", businessDay),
        purchaseLineId: line.id,
        productId: line.productId,
        supplierId,
        unitCost: line.unitCost,
        recommendedUnitPrice: line.recommendedUnitPrice,
        recommendedRetailPrice: line.recommendedRetailPrice, // the shop retail price deliveries from this batch start with
        initialQuantity: 0,
        remainingQuantity: 0,
        status: "PENDING_RECEIPT",
      },
    });
  }
}

/** Removes a purchase's lines and their still-empty batches (only before any receipt). */
export async function deleteLinesAndPendingBatches(tx: Tx, purchaseId: string): Promise<void> {
  const lineIds = (await tx.purchaseLine.findMany({ where: { purchaseId }, select: { id: true } })).map((l) => l.id);
  const used = await tx.stockBatch.count({
    where: { purchaseLineId: { in: lineIds }, OR: [{ status: { not: "PENDING_RECEIPT" } }, { initialQuantity: { gt: 0 } }] },
  });
  if (used > 0) throw new Error("Refusing to delete batches that have received stock.");
  await tx.stockBatch.deleteMany({ where: { purchaseLineId: { in: lineIds } } });
  await tx.purchaseLine.deleteMany({ where: { purchaseId } });
}

/**
 * "Amount paid now" (SRS 7.2 step 7): a supplier payment fully allocated to
 * this purchase plus exactly one money-out cashbook entry (FR-SUPPAY-04).
 */
export async function recordPaymentAtPurchase(
  tx: Tx,
  input: {
    purchaseId: string;
    purchaseNumber: string;
    supplierId: string;
    amount: string;
    method: PaymentMethod;
    reference: string | null;
    paymentDay: string;
    businessDay: string;
    userId: string;
  },
): Promise<{ paymentId: string; paymentNumber: string }> {
  const paymentNumber = await nextDocumentNumber(tx, "SUPPLIER_PAYMENT", input.businessDay);
  const payment = await tx.supplierPayment.create({
    data: {
      paymentNumber,
      supplierId: input.supplierId,
      paymentDate: toDbDate(input.paymentDay),
      amount: input.amount,
      method: input.method,
      reference: input.reference,
      notes: `Paid when placing ${input.purchaseNumber}`,
      createdById: input.userId,
    },
    select: { id: true },
  });
  await tx.supplierPaymentAllocation.create({
    data: { supplierPaymentId: payment.id, purchaseId: input.purchaseId, amount: input.amount },
  });
  await tx.cashbookEntry.create({
    data: {
      entryDate: toDbDate(input.paymentDay),
      direction: "OUT",
      entryType: "SUPPLIER_PAYMENT",
      amount: input.amount,
      method: input.method,
      description: `${paymentNumber} for ${input.purchaseNumber}`,
      supplierPaymentId: payment.id,
      createdById: input.userId,
    },
  });
  return { paymentId: payment.id, paymentNumber };
}

/**
 * Voids the supplier payments allocated to a purchase being cancelled and
 * reverses their cashbook entries. Refuses payments that also cover other
 * purchases: those must be handled in the Payments module.
 */
export async function voidPurchasePayments(
  tx: Tx,
  input: { purchaseId: string; userId: string; reason: string; businessDay: string },
): Promise<string[]> {
  const allocations = await tx.supplierPaymentAllocation.findMany({
    where: { purchaseId: input.purchaseId, supplierPayment: { status: "POSTED" } },
    select: {
      supplierPayment: {
        select: { id: true, paymentNumber: true, amount: true, method: true, _count: { select: { allocations: true } }, cashbookEntry: { select: { id: true } } },
      },
    },
  });
  const voided: string[] = [];
  for (const { supplierPayment: payment } of allocations) {
    if (payment._count.allocations > 1) {
      throw new PurchaseRuleError(`Payment ${payment.paymentNumber} also covers other purchases. Handle it in Payments first.`);
    }
    await tx.supplierPayment.update({
      where: { id: payment.id },
      data: { status: "VOIDED", voidedAt: new Date(), voidedById: input.userId, voidReason: input.reason },
    });
    if (payment.cashbookEntry) {
      await tx.cashbookEntry.create({
        data: {
          entryDate: toDbDate(input.businessDay),
          direction: "IN",
          entryType: "REVERSAL",
          amount: payment.amount,
          method: payment.method,
          description: `Reversal of ${payment.paymentNumber}: purchase cancelled`,
          reversalOfId: payment.cashbookEntry.id,
          createdById: input.userId,
        },
      });
    }
    voided.push(payment.paymentNumber);
  }
  return voided;
}

/**
 * For the GRN module (Stage 6): recompute a purchase's receipt status from
 * its lines after a GRN is confirmed or voided. Never applies to drafts or
 * cancelled purchases.
 */
export async function refreshReceiptStatus(tx: Tx, purchaseId: string): Promise<void> {
  const purchase = await tx.purchase.findUniqueOrThrow({ where: { id: purchaseId }, select: { status: true } });
  if (purchase.status === "DRAFT" || purchase.status === "CANCELLED") return;
  const lines = await tx.purchaseLine.findMany({ where: { purchaseId }, select: { quantity: true, receivedQuantity: true, closedQuantity: true } });
  const status = deriveReceiptStatus(
    lines.map((l) => ({ quantity: l.quantity.toString(), receivedQuantity: l.receivedQuantity.toString(), closedQuantity: l.closedQuantity.toString() })),
  );
  if (status !== purchase.status) await tx.purchase.update({ where: { id: purchaseId }, data: { status } });
}

/** A business-rule refusal with a message safe to show the owner. */
export class PurchaseRuleError extends Error {}

// ------------------------------------------------------- already paid ---
// "Already paid" (T122): goods bought and paid for outside the ERP before it
// was recorded. One PAID_BEFORE_SYSTEM purchase adjustment settles the total:
// not a payment (no supplier payment, allocation or cashbook entry), so cash,
// money out and the cashbook never move; the payable is total - paid -
// adjusted = 0 like any settled purchase.

/** The text of an "Already paid" settlement (shown on statements). */
export const PAID_BEFORE_REASON = "Already paid before recording in the ERP (no cash payment)";

/** Settles `amount` of a purchase as already paid. The caller updates the purchase's adjusted amount and status. */
export async function settleAsPaidBefore(tx: Tx, input: { purchaseId: string; amount: Prisma.Decimal; day: string; userId: string }): Promise<void> {
  if (!input.amount.greaterThan(0)) return; // a zero-total purchase is already settled
  await tx.purchaseAdjustment.create({
    data: {
      purchaseId: input.purchaseId,
      adjustmentDate: toDbDate(input.day),
      type: "PAID_BEFORE_SYSTEM",
      amount: input.amount,
      reason: PAID_BEFORE_REASON,
      createdById: input.userId,
    },
  });
}

/** Voids a purchase's "Already paid" settlement; returns the amount it settled. The caller updates the adjusted amount. */
export async function voidPaidBefore(tx: Tx, input: { purchaseId: string; userId: string; reason: string }): Promise<Prisma.Decimal> {
  const rows = await tx.purchaseAdjustment.findMany({
    where: { purchaseId: input.purchaseId, type: "PAID_BEFORE_SYSTEM", status: "POSTED" },
    select: { id: true, amount: true },
  });
  if (rows.length === 0) return new Prisma.Decimal(0);
  await tx.purchaseAdjustment.updateMany({
    where: { id: { in: rows.map((r) => r.id) } },
    data: { status: "VOIDED", voidedAt: new Date(), voidedById: input.userId, voidReason: input.reason.slice(0, 500) },
  });
  return rows.reduce((sum, r) => sum.plus(r.amount), new Prisma.Decimal(0));
}

/** How much of a purchase is settled as "Already paid" (posted settlement). */
export async function paidBeforeOf(tx: Pick<Tx, "purchaseAdjustment">, purchaseId: string): Promise<Prisma.Decimal> {
  const sum = await tx.purchaseAdjustment.aggregate({ where: { purchaseId, type: "PAID_BEFORE_SYSTEM", status: "POSTED" }, _sum: { amount: true } });
  return sum._sum.amount ?? new Prisma.Decimal(0);
}
