"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, type FormState, GENERIC_ERROR, isUniqueViolation } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { getBusinessContext } from "@/lib/business-context";
import { sqlTable } from "@/lib/db/sql";
import { nextDocumentNumber } from "@/lib/document-numbers";
import { Prisma } from "@/lib/generated/prisma/client";
import type { PurchaseAdjustmentType } from "@/lib/generated/prisma/enums";
import { grnLineVoidable } from "@/lib/inventory/rules";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { PurchaseRuleError, paymentStatusFor, refreshReceiptStatus } from "@/lib/purchases/posting";
import { canReceive } from "@/lib/purchases/rules";
import { calendarDateIn, toDbDate, zonedLocalToUtc } from "@/lib/time";
import { validateGrn } from "./validation";
import { reservedByBatch, reservingOrders } from "@/lib/inventory/reservations";

export type GrnFormState = FormState<string>;
type Tx = Prisma.TransactionClient;

const D = (value: string | number | Prisma.Decimal) => new Prisma.Decimal(value);

function revalidateReceiving(grnId: string | null, purchaseId: string, supplierId: string) {
  revalidatePath("/grn");
  if (grnId) revalidatePath(`/grn/${grnId}`);
  revalidatePath("/purchases");
  revalidatePath(`/purchases/${purchaseId}`);
  revalidatePath(`/suppliers/${supplierId}`);
  revalidatePath("/products");
  revalidatePath("/dashboard");
}

class FieldErrors extends Error {
  constructor(public errors: Record<string, string[]>) {
    super("validation");
  }
}

/**
 * Deductions from the supplier payable for this GRN (decision D2), capped at
 * what is still owed: a fully prepaid purchase can't go below zero payable
 * (refunds/credit notes belong to the Payments stage). Returns what couldn't
 * be credited.
 */
async function recordGrnAdjustments(
  tx: Tx,
  input: {
    purchase: { id: string; totalAmount: Prisma.Decimal; paidAmount: Prisma.Decimal; adjustedAmount: Prisma.Decimal };
    grnId: string;
    grnNumber: string;
    day: string;
    userId: string;
    shortage: Prisma.Decimal;
    rejection: Prisma.Decimal;
  },
): Promise<{ credited: Prisma.Decimal; uncredited: Prisma.Decimal }> {
  let room = input.purchase.totalAmount.minus(input.purchase.paidAmount).minus(input.purchase.adjustedAmount);
  let credited = D(0);
  const wanted = input.shortage.plus(input.rejection);
  const entries: [PurchaseAdjustmentType, Prisma.Decimal, string][] = [
    ["GRN_SHORTAGE", input.shortage, `${input.grnNumber}: closed quantity that will not be delivered`],
    ["GRN_REJECTION", input.rejection, `${input.grnNumber}: damaged or rejected goods`],
  ];
  for (const [type, amount, reason] of entries) {
    const take = Prisma.Decimal.min(amount, room);
    if (take.greaterThan(0)) {
      await tx.purchaseAdjustment.create({
        data: { purchaseId: input.purchase.id, grnId: input.grnId, adjustmentDate: toDbDate(input.day), type, amount: take, reason, createdById: input.userId },
      });
      room = room.minus(take);
      credited = credited.plus(take);
    }
  }
  if (credited.greaterThan(0)) {
    const adjusted = input.purchase.adjustedAmount.plus(credited);
    await tx.purchase.update({
      where: { id: input.purchase.id },
      data: { adjustedAmount: adjusted, paymentStatus: paymentStatusFor(input.purchase.totalAmount, input.purchase.paidAmount, adjusted) },
    });
  }
  return { credited, uncredited: wanted.minus(credited) };
}

// ------------------------------------------------------------- confirm ---

/**
 * Confirms a GRN for a purchase (SRS 7.3). In ONE transaction:
 * GRN + lines, accepted quantity into each line's batch (+ GRN_RECEIPT
 * movement), received/closed quantities on the purchase lines, supplier
 * payable deductions and the purchase receipt status. Either all of it
 * happens or none of it does.
 */
export async function confirmGrn(purchaseId: string, _prev: GrnFormState, formData: FormData): Promise<GrnFormState> {
  const { user } = await verifySession();
  if (!isUuid(purchaseId)) return { error: "Purchase not found." };
  const requestId = String(formData.get("requestId") ?? "");

  // A resubmitted form (double click, retry, back + submit) opens the GRN it already created.
  if (isUuid(requestId)) {
    const existing = await prisma.goodsReceivedNote.findUnique({ where: { requestId }, select: { id: true } });
    if (existing) redirect(`/grn/${existing.id}`);
  }

  let grnId: string;
  let supplierId: string;
  let notice = "grn-created";
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const now = new Date();

    const result = await prisma.$transaction(
      async (tx) => {
        // Serialise every receipt against this purchase.
        await tx.$queryRaw`SELECT id FROM ${sqlTable("purchases")} WHERE id = ${purchaseId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM ${sqlTable("purchase_lines")} WHERE purchase_id = ${purchaseId}::uuid ORDER BY line_no FOR UPDATE`;

        // Same submission already committed while we waited for the lock.
        if (isUuid(requestId)) {
          const already = await tx.goodsReceivedNote.findUnique({ where: { requestId }, select: { id: true, supplierId: true } });
          if (already) return { grnId: already.id, supplierId: already.supplierId, duplicate: true, uncredited: D(0) };
        }

        const purchase = await tx.purchase.findUnique({
          where: { id: purchaseId },
          select: {
            id: true,
            purchaseNumber: true,
            supplierId: true,
            status: true,
            purchaseDate: true,
            totalAmount: true,
            paidAmount: true,
            adjustedAmount: true,
            lines: {
              orderBy: { lineNo: "asc" },
              select: {
                id: true,
                productId: true,
                quantity: true,
                receivedQuantity: true,
                closedQuantity: true,
                unitCost: true,
                productNameEnSnapshot: true,
                productNameSiSnapshot: true,
                skuSnapshot: true,
                unitNameSnapshot: true,
                batch: { select: { id: true } },
                product: { select: { unit: { select: { allowsDecimal: true } } } },
              },
            },
          },
        });
        if (!purchase) throw new PurchaseRuleError("This purchase no longer exists.");
        const allowed = canReceive(purchase);
        if (!allowed.allowed) throw new PurchaseRuleError(allowed.reason);

        const parsed = validateGrn(formData, {
          lines: purchase.lines.map((l) => ({
            id: l.id,
            quantity: l.quantity.toString(),
            receivedQuantity: l.receivedQuantity.toString(),
            closedQuantity: l.closedQuantity.toString(),
            unitCost: l.unitCost.toString(),
            allowsDecimal: l.product.unit.allowsDecimal,
          })),
          receivedAt: zonedLocalToUtc(String(formData.get("receivedAt") ?? ""), timezone),
          now,
          purchaseDay: purchase.purchaseDate,
        });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const grn = parsed.value;
        const receivedDay = calendarDateIn(timezone, grn.receivedAt);

        const grnNumber = await nextDocumentNumber(tx, "GRN", today);
        const created = await tx.goodsReceivedNote.create({
          data: {
            grnNumber,
            purchaseId: purchase.id,
            supplierId: purchase.supplierId,
            receivedAt: grn.receivedAt,
            receivedById: user.id,
            status: "CONFIRMED",
            confirmedAt: now,
            deliveryReference: grn.deliveryReference,
            requestId: grn.requestId,
            notes: grn.notes,
          },
          select: { id: true },
        });

        let lineNo = 0;
        let shortage = D(0);
        let rejection = D(0);
        for (const line of grn.lines) {
          const pl = purchase.lines.find((l) => l.id === line.purchaseLineId)!;
          if (!pl.batch) throw new Error(`Purchase line ${pl.id} has no batch.`);
          const grnLine = await tx.grnLine.create({
            data: {
              grnId: created.id,
              lineNo: ++lineNo,
              purchaseLineId: pl.id,
              batchId: pl.batch.id,
              productId: pl.productId,
              productNameEnSnapshot: pl.productNameEnSnapshot,
              productNameSiSnapshot: pl.productNameSiSnapshot,
              skuSnapshot: pl.skuSnapshot,
              unitNameSnapshot: pl.unitNameSnapshot,
              quantityExpected: line.expected,
              quantityReceived: line.received,
              quantityAccepted: line.accepted,
              quantityDamaged: line.damaged,
              quantityRejected: line.rejected,
              quantityShort: line.short,
              closesLine: line.closesLine,
              unitCost: line.unitCost,
              acceptedValue: line.acceptedValue,
              discrepancyNote: line.note,
            },
            select: { id: true },
          });

          // Only ACCEPTED quantity becomes stock, in this purchase line's own batch.
          if (D(line.accepted).greaterThan(0)) {
            const batch = await tx.stockBatch.update({
              where: { id: pl.batch.id },
              data: {
                initialQuantity: { increment: line.accepted },
                remainingQuantity: { increment: line.accepted },
                status: "ACTIVE",
              },
              select: { remainingQuantity: true, firstReceivedAt: true },
            });
            if (!batch.firstReceivedAt) {
              await tx.stockBatch.update({ where: { id: pl.batch.id }, data: { firstReceivedAt: grn.receivedAt } });
            }
            await tx.stockMovement.create({
              data: {
                batchId: pl.batch.id,
                productId: pl.productId,
                movementType: "GRN_RECEIPT",
                quantityChange: line.accepted,
                balanceAfter: batch.remainingQuantity,
                movementDate: toDbDate(receivedDay),
                grnLineId: grnLine.id,
                reason: `${grnNumber} (${purchase.purchaseNumber})`,
                createdById: user.id,
              },
            });
          }

          // DB CHECK keeps received + closed <= ordered even under concurrency.
          await tx.purchaseLine.update({
            where: { id: pl.id },
            data: {
              receivedQuantity: { increment: line.received },
              ...(line.closesLine ? { closedQuantity: { increment: line.short } } : {}),
            },
          });

          shortage = shortage.plus(line.closedValue);
          if (grn.adjustPayable) rejection = rejection.plus(line.rejectedValue);
        }

        const { uncredited } = await recordGrnAdjustments(tx, {
          purchase,
          grnId: created.id,
          grnNumber,
          day: receivedDay,
          userId: user.id,
          shortage,
          rejection,
        });
        await refreshReceiptStatus(tx, purchase.id);

        await writeAuditLog(
          {
            actorId: user.id,
            action: "grn.confirm",
            entityType: "goods_received_note",
            entityId: created.id,
            after: {
              grnNumber,
              purchase: purchase.purchaseNumber,
              lines: grn.lines.map((l) => ({ purchaseLineId: l.purchaseLineId, received: l.received, accepted: l.accepted, damaged: l.damaged, rejected: l.rejected, short: l.short, closesLine: l.closesLine })),
              payableDeducted: shortage.plus(rejection).minus(uncredited).toFixed(2),
              uncredited: uncredited.toFixed(2),
            },
            ...meta,
          },
          tx,
        );
        return { grnId: created.id, supplierId: purchase.supplierId, duplicate: false, uncredited };
      },
      { timeout: 30_000 },
    );
    grnId = result.grnId;
    supplierId = result.supplierId;
    if (result.uncredited.greaterThan(0)) notice = "grn-created-uncredited";
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof PurchaseRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.goodsReceivedNote.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/grn/${existing.id}`);
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && /purchase_lines_receipt_range/.test(String(error.meta?.message ?? error.message))) {
      return { error: "Another GRN just received some of these goods. Reload the page to see what is still outstanding." };
    }
    console.error("[grn] confirm failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidateReceiving(grnId, purchaseId, supplierId);
  redirect(`/grn/${grnId}?notice=${notice}`);
}

// ---------------------------------------------------------------- void ---

/**
 * Voids a confirmed GRN (FR-GRN-07): reverses its stock (only if that stock
 * is still in the batches), received/closed quantities and payable
 * deductions, then recomputes the purchase status. Nothing is deleted.
 */
export async function voidGrn(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "GRN not found." };
  const reason = String(reasonInput ?? "").normalize("NFC").trim();
  if (reason.length < 3) return { ok: false, error: "Enter a reason for voiding (at least 3 characters)." };
  if (reason.length > 500) return { ok: false, error: "Keep the reason under 500 characters." };

  let purchaseId: string;
  let supplierId: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const result = await prisma.$transaction(
      async (tx) => {
        const head = await tx.goodsReceivedNote.findUnique({ where: { id }, select: { purchaseId: true } });
        if (!head) throw new PurchaseRuleError("This GRN no longer exists.");
        await tx.$queryRaw`SELECT id FROM ${sqlTable("purchases")} WHERE id = ${head.purchaseId}::uuid FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM ${sqlTable("goods_received_notes")} WHERE id = ${id}::uuid FOR UPDATE`;

        const grn = await tx.goodsReceivedNote.findUniqueOrThrow({
          where: { id },
          select: {
            grnNumber: true,
            status: true,
            purchaseId: true,
            supplierId: true,
            lines: { select: { id: true, batchId: true, productId: true, purchaseLineId: true, quantityReceived: true, quantityAccepted: true, quantityShort: true, closesLine: true } },
            purchaseAdjustments: { where: { status: "POSTED" }, select: { id: true, amount: true } },
          },
        });
        if (grn.status !== "CONFIRMED") throw new PurchaseRuleError("Only confirmed GRNs can be voided.");

        for (const line of grn.lines) {
          if (line.quantityAccepted.greaterThan(0)) {
            await tx.$queryRaw`SELECT id FROM ${sqlTable("stock_batches")} WHERE id = ${line.batchId}::uuid FOR UPDATE`;
            const batch = await tx.stockBatch.findUniqueOrThrow({ where: { id: line.batchId }, select: { batchNumber: true, remainingQuantity: true, initialQuantity: true } });
            if (!grnLineVoidable({ accepted: line.quantityAccepted.toString(), remaining: batch.remainingQuantity.toString(), initial: batch.initialQuantity.toString() })) {
              throw new PurchaseRuleError(
                `Stock in batch ${batch.batchNumber} has been delivered or adjusted since this GRN, so it can't be voided. Reverse those stock changes first.`,
              );
            }
            // T135: stock reserved by orders waiting for delivery can't be taken back either.
            if ((await reservedByBatch(tx, [line.batchId])).has(line.batchId)) {
              const orders = await reservingOrders(tx, line.batchId);
              throw new PurchaseRuleError(
                `Stock in batch ${batch.batchNumber} is reserved for orders waiting for delivery (${orders.join(", ")}), so this GRN can't be voided. Change or cancel those orders first.`,
              );
            }
            const initial = batch.initialQuantity.minus(line.quantityAccepted);
            const updated = await tx.stockBatch.update({
              where: { id: line.batchId },
              data: {
                remainingQuantity: { decrement: line.quantityAccepted },
                initialQuantity: initial,
                ...(initial.isZero() ? { status: "PENDING_RECEIPT", firstReceivedAt: null } : {}),
              },
              select: { remainingQuantity: true },
            });
            await tx.stockMovement.create({
              data: {
                batchId: line.batchId,
                productId: line.productId,
                movementType: "GRN_REVERSAL",
                quantityChange: line.quantityAccepted.negated(),
                balanceAfter: updated.remainingQuantity,
                movementDate: toDbDate(today),
                grnLineId: line.id,
                reason: `${grn.grnNumber} voided: ${reason}`,
                createdById: user.id,
              },
            });
          }
          await tx.purchaseLine.update({
            where: { id: line.purchaseLineId },
            data: {
              receivedQuantity: { decrement: line.quantityReceived },
              ...(line.closesLine ? { closedQuantity: { decrement: line.quantityShort } } : {}),
            },
          });
        }

        const reversed = grn.purchaseAdjustments.reduce((sum, a) => sum.plus(a.amount), D(0));
        if (grn.purchaseAdjustments.length > 0) {
          await tx.purchaseAdjustment.updateMany({
            where: { id: { in: grn.purchaseAdjustments.map((a) => a.id) } },
            data: { status: "VOIDED", voidedAt: new Date(), voidedById: user.id, voidReason: `${grn.grnNumber} voided: ${reason}` },
          });
          const purchase = await tx.purchase.findUniqueOrThrow({ where: { id: grn.purchaseId }, select: { totalAmount: true, paidAmount: true, adjustedAmount: true } });
          const adjusted = purchase.adjustedAmount.minus(reversed);
          await tx.purchase.update({
            where: { id: grn.purchaseId },
            data: { adjustedAmount: adjusted, paymentStatus: paymentStatusFor(purchase.totalAmount, purchase.paidAmount, adjusted) },
          });
        }

        await tx.goodsReceivedNote.update({ where: { id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: user.id, voidReason: reason } });
        await refreshReceiptStatus(tx, grn.purchaseId);
        await writeAuditLog(
          { actorId: user.id, action: "grn.void", entityType: "goods_received_note", entityId: id, reason, after: { status: "VOIDED", adjustmentsReversed: reversed.toFixed(2) }, ...meta },
          tx,
        );
        return { purchaseId: grn.purchaseId, supplierId: grn.supplierId };
      },
      { timeout: 30_000 },
    );
    purchaseId = result.purchaseId;
    supplierId = result.supplierId;
  } catch (error) {
    if (error instanceof PurchaseRuleError) return { ok: false, error: error.message };
    console.error("[grn] void failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateReceiving(id, purchaseId, supplierId);
  return { ok: true, message: "GRN voided. Its stock and received quantities were reversed." };
}
