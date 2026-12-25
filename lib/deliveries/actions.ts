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
import { lockShop } from "@/lib/finance/posting";
import { InsufficientStockError, InventoryRuleError, moveStock } from "@/lib/inventory/posting";
import { type DeliveryBatch, listDeliveryBatches } from "./queries";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { paymentStatusFor } from "@/lib/purchases/posting";
import { calendarDateIn, toDbDate } from "@/lib/time";
import { DeliveryRuleError, recordPaymentAtDelivery, voidDeliveryPayments } from "./posting";
import { type DeliveryProductOption, type DeliveryShopOption, searchProductsForDelivery, searchShopsForDelivery } from "./queries";
import { deliveryVoidBlock, invoiceDisplayName } from "./rules";
import { type DeliveryBatchInfo, parseDeliveryLines, submittedBatchIds, validateDelivery } from "./validation";

export type DeliveryFormState = FormState<string>;

const D = (value: string | number | Prisma.Decimal) => new Prisma.Decimal(value);

class FieldErrors extends Error {
  constructor(public errors: Record<string, string[]>) {
    super("validation");
  }
}

function revalidateDeliveries(ids: { deliveryId?: string; shopId?: string; productIds?: string[] }) {
  revalidatePath("/deliveries");
  if (ids.deliveryId) revalidatePath(`/(app)/deliveries/[id]`, "layout");
  revalidatePath("/invoices");
  revalidatePath("/shops");
  if (ids.shopId) revalidatePath(`/shops/${ids.shopId}`);
  revalidatePath("/(app)/inventory", "layout");
  revalidatePath("/products");
  for (const id of ids.productIds ?? []) revalidatePath(`/products/${id}`);
  revalidatePath("/(app)/grn/[id]", "page");
  revalidatePath("/dashboard");
}

// ---------------------------------------------------------------- search ---

export async function searchDeliveryShops(q: string): Promise<DeliveryShopOption[]> {
  await verifySession();
  return searchShopsForDelivery(typeof q === "string" ? q : "");
}

export async function searchDeliveryProducts(q: string): Promise<DeliveryProductOption[]> {
  await verifySession();
  return searchProductsForDelivery(typeof q === "string" ? q : "");
}

/** Batches with stock for one product, for manual selection (FR-SALE-02, FR-STK-03), with their default prices. */
export async function fetchDeliveryBatches(productId: string): Promise<DeliveryBatch[]> {
  await verifySession();
  return listDeliveryBatches(typeof productId === "string" ? productId : "");
}

// ---------------------------------------------------------------- create ---

/**
 * Confirms a delivery (SRS 7.4 step 12). In ONE transaction: lock the chosen
 * batches, validate everything against their current quantities, number the
 * invoice, save the invoice with shop/product/price/cost snapshots and one
 * line per batch allocation, take each quantity out of exactly its batch
 * (DELIVERY_OUT movement), record any payment received now, and audit it.
 * Any failure rolls the whole delivery back: stock never moves without an
 * invoice, and an invoice never exists without its stock movements.
 */
export async function createDelivery(_prev: DeliveryFormState, formData: FormData): Promise<DeliveryFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");

  // A resubmitted form (double click, retry, back + submit) opens the invoice it already created.
  if (isUuid(requestId)) {
    const existing = await prisma.delivery.findUnique({ where: { requestId }, select: { id: true } });
    if (existing) redirect(`/deliveries/${existing.id}`);
  }

  const submitted = parseDeliveryLines(String(formData.get("lines") ?? "")) ?? [];
  let created: { id: string; shopId: string; productIds: string[] };
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const batchIds = submittedBatchIds(formData).sort();
    const shopIdInput = String(formData.get("shopId") ?? "").trim();

    const result = await prisma.$transaction(
      async (tx) => {
        // Lock order everywhere: shop, then invoices, then batches (no deadlocks). The shop
        // lock keeps balance snapshots taken by payments and adjustments exact.
        if (isUuid(shopIdInput)) await lockShop(tx, shopIdInput);
        // Lock every chosen batch in a fixed order (no deadlocks between two deliveries).
        if (batchIds.length > 0) {
          await tx.$queryRaw`SELECT id FROM ${sqlTable("stock_batches")} WHERE id = ANY(${batchIds}::uuid[]) ORDER BY id FOR UPDATE`;
        }
        if (isUuid(requestId)) {
          const already = await tx.delivery.findUnique({ where: { requestId }, select: { id: true, shopId: true } });
          if (already) return { id: already.id, shopId: already.shopId, productIds: [] as string[] };
        }

        const rows = await tx.stockBatch.findMany({
          where: { id: { in: batchIds } },
          select: {
            id: true,
            batchNumber: true,
            productId: true,
            status: true,
            remainingQuantity: true,
            unitCost: true,
            recommendedUnitPrice: true,
            recommendedRetailPrice: true,
            firstReceivedAt: true,
            product: { select: { nameEn: true, nameSi: true, sku: true, isActive: true, unit: { select: { name: true, allowsDecimal: true } } } },
          },
        });
        const batches = new Map<string, DeliveryBatchInfo>(
          rows.map((b) => [
            b.id,
            {
              id: b.id,
              number: b.batchNumber,
              productId: b.productId,
              status: b.status,
              available: b.remainingQuantity.toString(),
              unitCost: b.unitCost.toFixed(4),
              recommendedPrice: b.recommendedUnitPrice.toFixed(2),
              receivedDay: b.firstReceivedAt ? calendarDateIn(timezone, b.firstReceivedAt) : null,
              product: { nameEn: b.product.nameEn, isActive: b.product.isActive, allowsDecimal: b.product.unit.allowsDecimal },
            },
          ]),
        );
        const shop = isUuid(shopIdInput)
          ? await tx.shop.findUnique({ where: { id: shopIdInput }, select: { id: true, name: true, ownerName: true, phone: true, address: true, city: true, isActive: true } })
          : null;

        const parsed = validateDelivery(formData, { today, shop, batches });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const delivery = parsed.value;
        if (!shop) throw new DeliveryRuleError("Choose a valid shop.");

        const invoiceNumber = await nextDocumentNumber(tx, "INVOICE", today);
        const paid = D(delivery.payment.amount);
        const address = [shop.address, shop.city].map((part) => part?.trim()).filter(Boolean).join(", ") || null;
        const saved = await tx.delivery.create({
          data: {
            invoiceNumber,
            shopId: shop.id,
            deliveryDate: toDbDate(delivery.deliveryDate),
            shopNameSnapshot: shop.name,
            shopOwnerNameSnapshot: shop.ownerName,
            shopPhoneSnapshot: shop.phone,
            shopAddressSnapshot: address,
            totalAmount: delivery.total,
            shopPotentialProfit: delivery.shopProfit,
            cogsAmount: delivery.cogs,
            paidAmount: paid,
            paymentStatus: paymentStatusFor(D(delivery.total), paid, D(0)),
            invoiceNote: delivery.invoiceNote,
            internalNotes: delivery.internalNotes,
            requestId: delivery.requestId,
            createdById: user.id,
          },
          select: { id: true },
        });

        let lineNo = 0;
        for (const line of delivery.lines) {
          const batch = rows.find((b) => b.id === line.batchId)!;
          const savedLine = await tx.deliveryLine.create({
            data: {
              deliveryId: saved.id,
              lineNo: ++lineNo,
              productId: line.productId,
              batchId: line.batchId,
              quantity: line.quantity,
              productNameEnSnapshot: batch.product.nameEn,
              productNameSiSnapshot: batch.product.nameSi,
              invoiceDisplayNameSnapshot: invoiceDisplayName(batch.product.nameSi, batch.product.nameEn),
              skuSnapshot: batch.product.sku,
              unitNameSnapshot: batch.product.unit.name,
              unitCostSnapshot: line.unitCost,
              recommendedUnitPriceSnapshot: line.recommendedPrice,
              distributorUnitPrice: line.distributorPrice,
              shopRetailUnitPrice: line.retailPrice,
              lineTotal: line.lineTotal,
              lineCost: line.lineCost,
              shopPotentialProfit: line.shopProfit,
            },
            select: { id: true },
          });
          // "Use these prices for future deliveries": the batch's defaults change from now on.
          // This invoice and every earlier one keep their own price snapshots.
          if (line.saveAsBatchPrices) {
            const before = { sellingPrice: batch.recommendedUnitPrice.toFixed(2), retailPrice: batch.recommendedRetailPrice?.toFixed(2) ?? null };
            const after = { sellingPrice: line.distributorPrice, retailPrice: line.retailPrice };
            if (before.sellingPrice !== after.sellingPrice || before.retailPrice !== after.retailPrice) {
              await tx.stockBatch.update({ where: { id: batch.id }, data: { recommendedUnitPrice: line.distributorPrice, recommendedRetailPrice: line.retailPrice } });
              await writeAuditLog(
                { actorId: user.id, action: "batch.prices.update", entityType: "stock_batch", entityId: batch.id, before, after: { ...after, via: invoiceNumber }, ...meta },
                tx,
              );
            }
          }
          // Only the selected batch loses stock; refuses (and rolls back) if it no longer holds enough.
          await moveStock(tx, {
            batchId: line.batchId,
            change: D(line.quantity).negated(),
            type: "DELIVERY_OUT",
            source: { deliveryLineId: savedLine.id },
            day: delivery.deliveryDate,
            reason: `${invoiceNumber} to ${shop.name}`,
            userId: user.id,
          });
        }

        let receipt: string | null = null;
        if (paid.greaterThan(0) && delivery.payment.method) {
          receipt = (
            await recordPaymentAtDelivery(tx, {
              deliveryId: saved.id,
              invoiceNumber,
              shopId: shop.id,
              amount: delivery.payment.amount,
              method: delivery.payment.method,
              reference: delivery.payment.reference,
              day: delivery.deliveryDate,
              userId: user.id,
            })
          ).receiptNumber;
        }

        await writeAuditLog(
          {
            actorId: user.id,
            action: "delivery.create",
            entityType: "delivery",
            entityId: saved.id,
            after: {
              invoiceNumber,
              shop: shop.name,
              date: delivery.deliveryDate,
              total: delivery.total,
              cogs: delivery.cogs,
              paid: delivery.payment.amount,
              receipt,
              lines: delivery.lines.map((l) => ({
                batch: batches.get(l.batchId)?.number,
                quantity: l.quantity,
                distributorPrice: l.distributorPrice,
                retailPrice: l.retailPrice,
                unitCost: l.unitCost,
              })),
            },
            ...meta,
          },
          tx,
        );
        return { id: saved.id, shopId: shop.id, productIds: [...new Set(delivery.lines.map((l) => l.productId))] };
      },
      { timeout: 30_000 },
    );
    created = result;
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof InsufficientStockError) {
      // Another delivery or adjustment took this stock after the page was loaded.
      const batch = await prisma.stockBatch.findUnique({ where: { batchNumber: error.batchNumber }, select: { id: true } });
      const index = submitted.findIndex((l) => l.batchId === batch?.id);
      const message = `Only ${error.available.toString()} left in batch ${error.batchNumber}: stock was just taken by another delivery or adjustment.`;
      return index >= 0 ? { fieldErrors: { [`lines.${index}.quantity`]: [message] } } : { error: message };
    }
    if (error instanceof InventoryRuleError || error instanceof DeliveryRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.delivery.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/deliveries/${existing.id}`);
    }
    console.error("[deliveries] create failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidateDeliveries({ deliveryId: created.id, shopId: created.shopId, productIds: created.productIds });
  redirect(`/deliveries/${created.id}?notice=delivery-created`);
}

// ------------------------------------------------------------------ void ---

/**
 * Voids (cancels) a delivery (FR-AUD-02, SRS 5.5): every allocation goes back
 * to the SAME batch it came from (DELIVERY_REVERSAL movements), payments taken
 * at delivery are voided with a cashbook reversal, and the invoice stays on
 * record marked VOID. Nothing is deleted; a second void is refused.
 */
export async function voidDelivery(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Delivery not found." };
  const reason = String(reasonInput ?? "").normalize("NFC").trim();
  if (reason.length < 3) return { ok: false, error: "Enter a reason for voiding (at least 3 characters)." };
  if (reason.length > 500) return { ok: false, error: "Keep the reason under 500 characters." };

  let shopId: string;
  let productIds: string[];
  let number: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const result = await prisma.$transaction(
      async (tx) => {
        // Same lock order as payments and balance adjustments: shop, then the invoice.
        const head = await tx.delivery.findUnique({ where: { id }, select: { shopId: true } });
        if (!head) throw new DeliveryRuleError("This delivery no longer exists.");
        await lockShop(tx, head.shopId);
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM ${sqlTable("deliveries")} WHERE id = ${id}::uuid FOR UPDATE`;
        if (locked.length === 0) throw new DeliveryRuleError("This delivery no longer exists.");
        const delivery = await tx.delivery.findUniqueOrThrow({
          where: { id },
          select: {
            invoiceNumber: true,
            status: true,
            shopId: true,
            lines: { orderBy: { lineNo: "asc" }, select: { id: true, batchId: true, productId: true, quantity: true } },
            allocations: {
              select: {
                payment: {
                  select: {
                    id: true,
                    receiptNumber: true,
                    amount: true,
                    method: true,
                    status: true,
                    _count: { select: { allocations: true } },
                    cashbookEntry: { select: { id: true } },
                  },
                },
              },
            },
            _count: { select: { adjustmentAllocations: { where: { adjustment: { reversedBy: { is: null } } } } } },
          },
        });
        const posted = delivery.allocations.map((a) => a.payment).filter((p) => p.status === "POSTED");
        const block = deliveryVoidBlock({
          status: delivery.status,
          sharedPayments: posted.filter((p) => p._count.allocations > 1).map((p) => p.receiptNumber),
          adjustments: delivery._count.adjustmentAllocations,
        });
        if (block) throw new DeliveryRuleError(block);

        // Back to exactly the batches the stock came from.
        const batchIds = [...new Set(delivery.lines.map((l) => l.batchId))].sort();
        await tx.$queryRaw`SELECT id FROM ${sqlTable("stock_batches")} WHERE id = ANY(${batchIds}::uuid[]) ORDER BY id FOR UPDATE`;
        for (const line of delivery.lines) {
          await moveStock(tx, {
            batchId: line.batchId,
            change: line.quantity,
            type: "DELIVERY_REVERSAL",
            source: { deliveryLineId: line.id },
            day: today,
            reason: `${delivery.invoiceNumber} voided: ${reason}`,
            userId: user.id,
          });
        }

        const voidedReceipts = await voidDeliveryPayments(tx, {
          payments: posted.map((p) => ({ id: p.id, receiptNumber: p.receiptNumber, amount: p.amount, method: p.method, cashbookEntryId: p.cashbookEntry?.id ?? null })),
          invoiceNumber: delivery.invoiceNumber,
          reason,
          day: today,
          userId: user.id,
        });

        await tx.delivery.update({
          where: { id },
          data: { status: "VOIDED", voidedAt: new Date(), voidedById: user.id, voidReason: reason, paidAmount: 0, paymentStatus: "UNPAID" },
        });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "delivery.void",
            entityType: "delivery",
            entityId: id,
            reason,
            after: { status: "VOIDED", stockReturned: delivery.lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity.toString() })), paymentsVoided: voidedReceipts },
            ...meta,
          },
          tx,
        );
        return { shopId: delivery.shopId, productIds: [...new Set(delivery.lines.map((l) => l.productId))], number: delivery.invoiceNumber, receipts: voidedReceipts };
      },
      { timeout: 30_000 },
    );
    shopId = result.shopId;
    productIds = result.productIds;
    number = result.number;
  } catch (error) {
    if (error instanceof DeliveryRuleError || error instanceof InventoryRuleError) return { ok: false, error: error.message };
    console.error("[deliveries] void failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateDeliveries({ deliveryId: id, shopId, productIds });
  return { ok: true, message: `${number} voided. Its stock went back to the original batches.` };
}
