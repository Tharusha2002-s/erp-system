"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, type FormState, GENERIC_ERROR, isUniqueViolation } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { getBusinessContext } from "@/lib/business-context";
import { nextDocumentNumber } from "@/lib/document-numbers";
import { Prisma } from "@/lib/generated/prisma/client";
import { parseFixed, toPlainString } from "@/lib/fixed-decimal";
import { isUuid } from "@/lib/master-data/validation";
import { retailPriceOf } from "@/lib/purchases/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn } from "@/lib/time";
import { InsufficientStockError, InventoryRuleError, lockBatch, moveStock } from "./posting";
import { type SelectableBatch, listSelectableBatches } from "./queries";
import { ADJUSTMENT_REASON_LABEL, adjustmentReversalBlock } from "./rules";
import { parseQuantity, validateAdjustment } from "./validation";

export type AdjustmentFormState = FormState<string>;

class FieldErrors extends Error {
  constructor(public errors: Record<string, string[]>) {
    super("validation");
  }
}

/** Stock figures appear across the inventory section, product pages, GRN void checks and the dashboard. */
function revalidateInventory(ids: { productId?: string }) {
  revalidatePath("/(app)/inventory", "layout");
  if (ids.productId) revalidatePath(`/products/${ids.productId}`);
  revalidatePath("/products");
  revalidatePath("/(app)/grn/[id]", "page");
  revalidatePath("/dashboard");
}

// ------------------------------------------------------------ adjustment ---

/**
 * Manual stock adjustment of ONE selected batch (FR-STK-05). In one
 * transaction: lock the batch, validate against its current quantity, number
 * the adjustment, change remaining_quantity with its ADJUSTMENT movement and
 * write the audit log. initial_quantity (what GRNs accepted) never changes.
 */
export async function createStockAdjustment(_prev: AdjustmentFormState, formData: FormData): Promise<AdjustmentFormState> {
  const { user } = await verifySession();
  const batchId = String(formData.get("batchId") ?? "");
  const requestId = String(formData.get("requestId") ?? "");
  if (!isUuid(batchId)) return { fieldErrors: { batchId: ["Choose the batch to adjust."] } };

  // A resubmitted form (double click, retry, back + submit) opens the adjustment it already made.
  if (isUuid(requestId)) {
    const existing = await prisma.stockAdjustment.findUnique({ where: { requestId }, select: { id: true } });
    if (existing) redirect(`/inventory/adjustments/${existing.id}`);
  }

  let adjustmentId: string;
  let productId: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();

    const result = await prisma.$transaction(
      async (tx) => {
        if (!(await lockBatch(tx, batchId))) throw new InventoryRuleError("This batch no longer exists.");
        if (isUuid(requestId)) {
          const already = await tx.stockAdjustment.findUnique({ where: { requestId }, select: { id: true, batch: { select: { productId: true } } } });
          if (already) return { adjustmentId: already.id, productId: already.batch.productId };
        }

        const batch = await tx.stockBatch.findUniqueOrThrow({
          where: { id: batchId },
          select: {
            batchNumber: true,
            status: true,
            remainingQuantity: true,
            unitCost: true,
            firstReceivedAt: true,
            productId: true,
            product: { select: { nameEn: true, unit: { select: { allowsDecimal: true } } } },
          },
        });
        const parsed = validateAdjustment(formData, {
          batch: {
            status: batch.status,
            remaining: batch.remainingQuantity.toString(),
            unitCost: batch.unitCost.toString(),
            allowsDecimal: batch.product.unit.allowsDecimal,
            firstReceivedDay: batch.firstReceivedAt ? calendarDateIn(timezone, batch.firstReceivedAt) : null,
          },
          today,
        });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const adj = parsed.value;

        const number = await nextDocumentNumber(tx, "STOCK_ADJUSTMENT", today);
        const created = await tx.stockAdjustment.create({
          data: {
            adjustmentNumber: number,
            batchId,
            adjustmentDate: new Date(`${adj.day}T00:00:00Z`),
            quantityChange: adj.change,
            reason: adj.reason,
            reasonNote: adj.note,
            requestId: adj.requestId,
            createdById: user.id,
          },
          select: { id: true },
        });
        const moved = await moveStock(tx, {
          batchId,
          change: new Prisma.Decimal(adj.change),
          type: "ADJUSTMENT",
          source: { stockAdjustmentId: created.id },
          day: adj.day,
          reason: `${number}: ${ADJUSTMENT_REASON_LABEL[adj.reason]} - ${adj.note}`,
          userId: user.id,
        });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "stock.adjust",
            entityType: "stock_adjustment",
            entityId: created.id,
            reason: adj.note,
            before: { batch: batch.batchNumber, remaining: moved.before.toString() },
            after: { adjustment: number, change: adj.change, reason: adj.reason, remaining: moved.after.toString(), value: adj.value },
            ...meta,
          },
          tx,
        );
        return { adjustmentId: created.id, productId: batch.productId };
      },
      { timeout: 30_000 },
    );
    adjustmentId = result.adjustmentId;
    productId = result.productId;
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof InsufficientStockError) {
      return { fieldErrors: { quantity: [`Only ${error.available.toString()} available in this batch. Stock can't go below zero.`] } };
    }
    if (error instanceof InventoryRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.stockAdjustment.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/inventory/adjustments/${existing.id}`);
    }
    console.error("[inventory] adjustment failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidateInventory({ productId });
  redirect(`/inventory/adjustments/${adjustmentId}?notice=adjustment-created`);
}

// --------------------------------------------------------------- reverse ---

/**
 * Corrects a mistaken adjustment with a new REVERSAL adjustment of the
 * opposite quantity (the original and its movement stay untouched). An
 * adjustment can be reversed once (UNIQUE reversal_of_id).
 */
export async function reverseStockAdjustment(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Adjustment not found." };
  const reason = String(reasonInput ?? "").normalize("NFC").trim();
  if (reason.length < 3) return { ok: false, error: "Enter a reason for the reversal (at least 3 characters)." };
  if (reason.length > 500) return { ok: false, error: "Keep the reason under 500 characters." };

  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const result = await prisma.$transaction(
      async (tx) => {
        const head = await tx.stockAdjustment.findUnique({ where: { id }, select: { batchId: true } });
        if (!head) throw new InventoryRuleError("This adjustment no longer exists.");
        await lockBatch(tx, head.batchId);
        const original = await tx.stockAdjustment.findUniqueOrThrow({
          where: { id },
          select: {
            adjustmentNumber: true,
            quantityChange: true,
            reason: true,
            reversedBy: { select: { id: true } },
            batch: { select: { id: true, batchNumber: true, productId: true, remainingQuantity: true } },
          },
        });
        const blocked = adjustmentReversalBlock({
          reason: original.reason,
          reversed: Boolean(original.reversedBy),
          quantityChange: original.quantityChange.toString(),
          batchRemaining: original.batch.remainingQuantity.toString(),
        });
        if (blocked) throw new InventoryRuleError(blocked);

        const number = await nextDocumentNumber(tx, "STOCK_ADJUSTMENT", today);
        const change = original.quantityChange.negated();
        const created = await tx.stockAdjustment.create({
          data: {
            adjustmentNumber: number,
            batchId: original.batch.id,
            adjustmentDate: new Date(`${today}T00:00:00Z`),
            quantityChange: change,
            reason: "REVERSAL",
            reasonNote: reason,
            reversalOfId: id,
            createdById: user.id,
          },
          select: { id: true },
        });
        const moved = await moveStock(tx, {
          batchId: original.batch.id,
          change,
          type: "ADJUSTMENT",
          source: { stockAdjustmentId: created.id },
          day: today,
          reason: `${number}: reverses ${original.adjustmentNumber} - ${reason}`,
          userId: user.id,
        });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "stock.adjust.reverse",
            entityType: "stock_adjustment",
            entityId: id,
            reason,
            before: { remaining: moved.before.toString() },
            after: { reversal: number, change: change.toString(), remaining: moved.after.toString() },
            ...meta,
          },
          tx,
        );
        return { productId: original.batch.productId, number };
      },
      { timeout: 30_000 },
    );
    revalidateInventory({ productId: result.productId });
    return { ok: true, message: `Adjustment reversed by ${result.number}.` };
  } catch (error) {
    if (error instanceof InsufficientStockError) return { ok: false, error: "The stock this adjustment added has already been used, so it can't be reversed." };
    if (error instanceof InventoryRuleError) return { ok: false, error: error.message };
    if (isUniqueViolation(error, "reversal_of_id")) return { ok: false, error: "This adjustment has already been reversed." };
    console.error("[inventory] reversal failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}

// ---------------------------------------------------------- reorder level ---

/** Sets a product's reorder level (products.minimum_stock, SRS "Minimum Stock"). */
export async function setReorderLevel(productId: string, valueInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(productId)) return { ok: false, error: "Product not found." };
  try {
    const product = await prisma.product.findUnique({ where: { id: productId }, select: { minimumStock: true, unit: { select: { allowsDecimal: true } } } });
    if (!product) return { ok: false, error: "Product not found." };
    const parsed = parseQuantity(String(valueInput ?? "").trim() || "0", product.unit.allowsDecimal, { allowZero: true });
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { id: productId }, data: { minimumStock: parsed.value } });
      await writeAuditLog(
        {
          actorId: user.id,
          action: "product.reorder_level",
          entityType: "product",
          entityId: productId,
          before: { minimumStock: product.minimumStock.toString() },
          after: { minimumStock: parsed.value },
          ...meta,
        },
        tx,
      );
    });
  } catch (error) {
    console.error("[inventory] reorder level failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateInventory({ productId });
  return { ok: true, message: "Reorder level saved." };
}

// ------------------------------------------------------------ batch prices ---

/**
 * Changes the prices future deliveries from a batch start with: our selling
 * price and the shop retail price. Never the buying price (batch cost), and
 * never an issued invoice: every delivery line keeps its own price snapshot.
 */
export async function setBatchPrices(batchId: string, sellingInput: string, retailInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(batchId)) return { ok: false, error: "Batch not found." };
  const selling = parseFixed(String(sellingInput ?? "").trim(), 2, 12);
  if (!selling) return { ok: false, error: "Enter your selling price: 0 or more, up to 2 decimals." };
  const retail = retailPriceOf(String(retailInput ?? ""), toPlainString(selling));
  if (!retail.ok) return { ok: false, error: retail.error };
  try {
    const meta = await getRequestMeta();
    const outcome = await prisma.$transaction(async (tx) => {
      await lockBatch(tx, batchId);
      const batch = await tx.stockBatch.findUnique({ where: { id: batchId }, select: { status: true, recommendedUnitPrice: true, recommendedRetailPrice: true } });
      if (!batch) return "missing" as const;
      if (batch.status === "VOIDED") return "voided" as const;
      const before = { sellingPrice: batch.recommendedUnitPrice.toFixed(2), retailPrice: batch.recommendedRetailPrice?.toFixed(2) ?? null };
      const after = { sellingPrice: toPlainString(selling), retailPrice: retail.value };
      if (before.sellingPrice === after.sellingPrice && before.retailPrice === after.retailPrice) return "unchanged" as const;
      await tx.stockBatch.update({ where: { id: batchId }, data: { recommendedUnitPrice: after.sellingPrice, recommendedRetailPrice: after.retailPrice } });
      await writeAuditLog({ actorId: user.id, action: "batch.prices.update", entityType: "stock_batch", entityId: batchId, before, after, ...meta }, tx);
      return "saved" as const;
    });
    if (outcome === "missing") return { ok: false, error: "Batch not found." };
    if (outcome === "voided") return { ok: false, error: "This batch was voided with its purchase; its prices can't be changed." };
    if (outcome === "unchanged") return { ok: true, message: "No change: the batch already has these prices." };
  } catch (error) {
    if (error instanceof InventoryRuleError) return { ok: false, error: error.message };
    console.error("[inventory] batch prices failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePath(`/inventory/batches/${batchId}`);
  revalidateInventory({});
  return { ok: true, message: "Batch prices saved. Future deliveries from this batch start with them; issued invoices keep their prices." };
}

// ------------------------------------------------------- batch selection ---

/**
 * Batches the owner may choose for a product, for client-side pickers
 * (Stage 8 delivery lines use mode "available"). Read-only; the posting
 * transaction re-checks the chosen batch.
 */
export async function fetchSelectableBatches(productId: string, mode: "available" | "received" = "available"): Promise<SelectableBatch[]> {
  await verifySession();
  return listSelectableBatches(productId, mode === "received" ? "received" : "available");
}
