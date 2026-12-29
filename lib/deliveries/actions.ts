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
import { balanceOf, lockShop, shopItems } from "@/lib/finance/posting";
import { allocateOldestFirst } from "@/lib/finance/rules";
import { deliveredByProduct, orderProgress, splitDeliveryPayment, statusAfterDelivery, statusAfterVoid } from "@/lib/orders/rules";
import { InsufficientStockError, InventoryRuleError, moveStock } from "@/lib/inventory/posting";
import { type DeliveryBatch, listDeliveryBatches } from "./queries";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { paymentStatusFor } from "@/lib/purchases/posting";
import { calendarDateIn, fromDbDate, toDbDate } from "@/lib/time";
import { DeliveryRuleError, recordPaymentAtDelivery, replaceInvoicePayments, voidDeliveryPayments } from "./posting";
import { type DeliveryProductOption, type DeliveryShopOption, searchProductsForDelivery, searchShopsForDelivery } from "./queries";
import { availableForEdit, deliveryEditBlock, deliveryVoidBlock, heldByBatch, invoiceDisplayName, paymentExcess, sameInvoiceContent } from "./rules";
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

/**
 * Batches with stock for one product, for manual selection (FR-SALE-02, FR-STK-03), with their default prices.
 * When editing an invoice, its own quantities count as available (they go back to the batch on saving).
 */
export async function fetchDeliveryBatches(productId: string, editingId?: string): Promise<DeliveryBatch[]> {
  await verifySession();
  return listDeliveryBatches(typeof productId === "string" ? productId : "", typeof editingId === "string" ? editingId : undefined);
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
  let created: { id: string; shopId: string; productIds: string[]; orderId: string | null };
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
          const already = await tx.delivery.findUnique({ where: { requestId }, select: { id: true, shopId: true, orderId: true } });
          if (already) return { id: already.id, shopId: already.shopId, productIds: [] as string[], orderId: already.orderId };
        }
        // T132: delivering a shop order. Its row is locked so it is never delivered twice at once.
        const orderIdInput = String(formData.get("orderId") ?? "").trim();
        const order = isUuid(orderIdInput) ? await lockShopOrder(tx, orderIdInput) : null;
        if (isUuid(orderIdInput) && !order) throw new DeliveryRuleError("This order no longer exists.");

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

        // What the shop owes just before this delivery (under its lock): printed in the payment summary,
        // and the most that can be paid on top of this delivery.
        const items = shop ? await shopItems(tx, shop.id) : [];
        const previousOutstanding = balanceOf(items).toFixed(2);
        const parsed = validateDelivery(formData, { today, shop, batches, previousOutstanding });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const delivery = parsed.value;
        if (!shop) throw new DeliveryRuleError("Choose a valid shop.");
        if (order) {
          if (order.shopId !== shop.id) throw new DeliveryRuleError(`Order ${order.orderNumber} belongs to another shop.`);
          if (order.status !== "PENDING" && order.status !== "PARTIALLY_DELIVERED") {
            throw new DeliveryRuleError(order.status === "CANCELLED" ? `Order ${order.orderNumber} was cancelled.` : `Order ${order.orderNumber} has already been delivered.`);
          }
        }

        const invoiceNumber = await nextDocumentNumber(tx, "INVOICE", today);
        // Money received pays this invoice first; anything above its total pays the oldest open items.
        const split = splitDeliveryPayment(delivery.payment.amount, delivery.total);
        const paid = D(split.onInvoice);
        const older = D(split.toOlder).greaterThan(0) ? allocateOldestFirst(items, split.toOlder) : [];
        if (older === null) throw new DeliveryRuleError("The amount received is more than the shop owes with this delivery.");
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
            orderId: order?.id ?? null,
            previousBalance: previousOutstanding,
            receivedAtDelivery: delivery.payment.amount,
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
          // "Use this shop retail price for future deliveries": the batch's default changes
          // from now on. This invoice and every earlier one keep their own price snapshots.
          if (line.saveAsBatchPrices) {
            const before = { retailPrice: batch.recommendedRetailPrice?.toFixed(2) ?? null };
            const after = { retailPrice: line.retailPrice };
            if (before.retailPrice !== after.retailPrice) {
              await tx.stockBatch.update({ where: { id: batch.id }, data: { recommendedRetailPrice: line.retailPrice } });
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
        if (D(delivery.payment.amount).greaterThan(0) && delivery.payment.method) {
          receipt = (
            await recordPaymentAtDelivery(tx, {
              deliveryId: saved.id,
              invoiceNumber,
              shopId: shop.id,
              amount: delivery.payment.amount,
              onInvoice: split.onInvoice,
              older: older.map((o) => ({ kind: o.kind, id: o.id, amount: o.amount })),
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
              paidOnInvoice: split.onInvoice,
              paidOlder: older.map((o) => ({ number: o.number, amount: o.amount })),
              previousBalance: previousOutstanding,
              order: order?.orderNumber ?? null,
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
        // T132: the order follows what has now been delivered, and the owner's choice for any shortfall.
        if (order) {
          const status = await refreshOrderStatus(tx, order.id, { after: delivery.orderAfter, userId: user.id, invoiceNumber });
          await writeAuditLog(
            { actorId: user.id, action: "order.deliver", entityType: "shop_order", entityId: order.id, before: { status: order.status }, after: { status, invoice: invoiceNumber, rest: delivery.orderAfter }, ...meta },
            tx,
          );
        }
        return { id: saved.id, shopId: shop.id, productIds: [...new Set(delivery.lines.map((l) => l.productId))], orderId: order?.id ?? null };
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
  if (created.orderId) {
    revalidatePath("/orders");
    revalidatePath(`/orders/${created.orderId}`);
  }
  redirect(`/deliveries/${created.id}?notice=delivery-created`);
}

// ------------------------------------------------------------------ edit ---

/**
 * Saves changes to a posted invoice (T121): same id, same number, revision + 1.
 * In ONE transaction (shop(s), then the invoice, then the batches are locked):
 *   1. the current lines' stock goes back to exactly their own batches
 *      (DELIVERY_REVERSAL, dated the old delivery date) and they are marked
 *      replaced - they stay on record as the previous revision;
 *   2. the new lines are saved and take their stock from the chosen batches
 *      (DELIVERY_OUT, dated the new delivery date), checked like a new delivery
 *      with each batch's quantity including what the invoice held;
 *   3. total, cost of goods, shop margin and payment status are recalculated;
 *      payments and balance reductions stay exactly as they are (never
 *      duplicated); a total below what is already settled is refused;
 *   4. the change is audited with the reason, before and after.
 * Any failure rolls everything back: the invoice, its stock and its money stay
 * as they were. A stale form (someone else edited meanwhile) is refused.
 */
export async function updateDelivery(_prev: DeliveryFormState, formData: FormData): Promise<DeliveryFormState> {
  const { user } = await verifySession();
  const id = String(formData.get("deliveryId") ?? "");
  if (!isUuid(id)) return { error: "This delivery no longer exists." };
  const expectedRevision = Number(formData.get("revision"));
  const submitted = parseDeliveryLines(String(formData.get("lines") ?? "")) ?? [];
  let saved: { shopIds: string[]; productIds: string[]; receiptsReplaced: boolean };
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const shopIdInput = String(formData.get("shopId") ?? "").trim();

    saved = await prisma.$transaction(
      async (tx) => {
        const head = await tx.delivery.findUnique({ where: { id }, select: { shopId: true } });
        if (!head) throw new DeliveryRuleError("This delivery no longer exists.");
        // Lock order everywhere: shop(s), then the invoice, then batches (no deadlocks).
        const shopIds = [...new Set([head.shopId, ...(isUuid(shopIdInput) ? [shopIdInput] : [])])].sort();
        for (const shopId of shopIds) await lockShop(tx, shopId);
        await tx.$queryRaw`SELECT id FROM ${sqlTable("deliveries")} WHERE id = ${id}::uuid FOR UPDATE`;
        const current = await tx.delivery.findUniqueOrThrow({
          where: { id },
          select: {
            invoiceNumber: true,
            status: true,
            revision: true,
            shopId: true,
            deliveryDate: true,
            shopNameSnapshot: true,
            shopOwnerNameSnapshot: true,
            shopPhoneSnapshot: true,
            shopAddressSnapshot: true,
            totalAmount: true,
            cogsAmount: true,
            shopPotentialProfit: true,
            paidAmount: true,
            adjustedAmount: true,
            paymentStatus: true,
            invoiceNote: true,
            internalNotes: true,
            lines: {
              where: { replacedAt: null },
              orderBy: { lineNo: "asc" },
              select: {
                id: true,
                batchId: true,
                productId: true,
                quantity: true,
                distributorUnitPrice: true,
                shopRetailUnitPrice: true,
                unitCostSnapshot: true,
                lineTotal: true,
                batch: { select: { batchNumber: true } },
              },
            },
            _count: {
              select: {
                allocations: { where: { payment: { status: "POSTED" } } },
                adjustmentAllocations: { where: { adjustment: { reversedBy: { is: null } } } },
              },
            },
          },
        });
        if (current.status !== "POSTED") throw new DeliveryRuleError("This invoice has been voided, so it can't be edited.");
        if (current.revision !== expectedRevision || !shopIds.includes(current.shopId)) {
          throw new DeliveryRuleError("This invoice was changed after you opened it. Reload the page to edit the latest version.");
        }
        const lastLine = await tx.deliveryLine.aggregate({ where: { deliveryId: id }, _max: { lineNo: true } });

        // What the invoice holds now is available to the edit, batch by batch.
        const held = heldByBatch(current.lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity.toString() })));
        const batchIds = [...new Set([...held.keys(), ...submittedBatchIds(formData)])].sort();
        if (batchIds.length > 0) {
          await tx.$queryRaw`SELECT id FROM ${sqlTable("stock_batches")} WHERE id = ANY(${batchIds}::uuid[]) ORDER BY id FOR UPDATE`;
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
              available: availableForEdit(b.remainingQuantity.toString(), held.get(b.id)),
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
        const shopChanged = shopIdInput !== current.shopId;

        const parsed = validateDelivery(formData, { today, shop, batches, edit: { held: new Set(held.keys()), shopUnchanged: !shopChanged } });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const edit = parsed.value;
        if (!shop) throw new DeliveryRuleError("Choose a valid shop.");

        const block = deliveryEditBlock({
          status: current.status,
          shopChanged,
          postedPayments: current._count.allocations,
          reductions: current._count.adjustmentAllocations,
          newTotal: edit.total,
          paid: current.paidAmount.toFixed(2),
          adjusted: current.adjustedAmount.toFixed(2),
        });
        if (block) throw new DeliveryRuleError(block);
        // Below what was paid (T129): that much paid money comes off the invoice (receipts replaced below).
        const excess = D(paymentExcess({ newTotal: edit.total, paid: current.paidAmount.toFixed(2), adjusted: current.adjustedAmount.toFixed(2) }));
        const paidAfter = current.paidAmount.minus(excess);
        const before = {
          shopId: current.shopId,
          deliveryDate: fromDbDate(current.deliveryDate),
          invoiceNote: current.invoiceNote,
          internalNotes: current.internalNotes,
          lines: current.lines.map((l) => ({
            batchId: l.batchId,
            quantity: l.quantity.toString(),
            distributorPrice: l.distributorUnitPrice.toFixed(2),
            retailPrice: l.shopRetailUnitPrice.toFixed(2),
          })),
        };
        if (sameInvoiceContent(before, { shopId: shop.id, deliveryDate: edit.deliveryDate, invoiceNote: edit.invoiceNote, internalNotes: edit.internalNotes, lines: edit.lines })) {
          throw new DeliveryRuleError("Nothing changed: the invoice is the same as before.");
        }

        const number = current.invoiceNumber;
        const revision = current.revision + 1;
        const now = new Date();
        const note = `${number} edited (revision ${revision}): ${edit.reason}`;

        // 1. The current lines give their stock back to their own batches and become history.
        for (const line of current.lines) {
          await moveStock(tx, {
            batchId: line.batchId,
            change: line.quantity,
            type: "DELIVERY_REVERSAL",
            source: { deliveryLineId: line.id },
            day: before.deliveryDate,
            reason: note,
            userId: user.id,
          });
        }
        await tx.deliveryLine.updateMany({ where: { deliveryId: id, replacedAt: null }, data: { replacedAt: now } });

        // 2. The new lines take their stock, exactly as on a new delivery.
        let lineNo = lastLine._max.lineNo ?? 0;
        for (const line of edit.lines) {
          const batch = rows.find((b) => b.id === line.batchId)!;
          const savedLine = await tx.deliveryLine.create({
            data: {
              deliveryId: id,
              lineNo: ++lineNo,
              revision,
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
          if (line.saveAsBatchPrices) {
            const was = batch.recommendedRetailPrice?.toFixed(2) ?? null;
            if (was !== line.retailPrice) {
              await tx.stockBatch.update({ where: { id: batch.id }, data: { recommendedRetailPrice: line.retailPrice } });
              await writeAuditLog(
                {
                  actorId: user.id,
                  action: "batch.prices.update",
                  entityType: "stock_batch",
                  entityId: batch.id,
                  before: { retailPrice: was },
                  after: { retailPrice: line.retailPrice, via: number },
                  ...meta,
                },
                tx,
              );
            }
          }
          await moveStock(tx, {
            batchId: line.batchId,
            change: D(line.quantity).negated(),
            type: "DELIVERY_OUT",
            source: { deliveryLineId: savedLine.id },
            day: edit.deliveryDate,
            reason: `${number} (revision ${revision}) to ${shop.name}`,
            userId: user.id,
          });
        }

        // 3. Paid above the new total: the latest receipts give up the excess (voided and
        //    replaced by smaller ones, cashbook reversed); otherwise payments stay untouched.
        const replaced = excess.greaterThan(0)
          ? await replaceInvoicePayments(tx, { deliveryId: id, invoiceNumber: number, excess: excess.toFixed(2), reason: edit.reason ?? "invoice edited", day: today, userId: user.id })
          : [];
        for (const r of replaced) {
          await writeAuditLog(
            { actorId: user.id, action: "payment.replace", entityType: "customer_payment", entityId: r.voidedId, reason: edit.reason ?? undefined, before: { receipt: r.voided }, after: { replacement: r.replacement, keptAmount: r.kept, offInvoice: r.take, invoice: number, revision }, ...meta },
            tx,
          );
        }

        // 4. The invoice: new figures; paid follows the new total only when it was above it.
        const address = [shop.address, shop.city].map((part) => part?.trim()).filter(Boolean).join(", ") || null;
        await tx.delivery.update({
          where: { id },
          data: {
            revision,
            editedAt: now,
            editedById: user.id,
            shopId: shop.id,
            deliveryDate: toDbDate(edit.deliveryDate),
            // The printed shop details: refreshed when the shop changes, otherwise kept as issued.
            ...(shopChanged ? { shopNameSnapshot: shop.name, shopOwnerNameSnapshot: shop.ownerName, shopPhoneSnapshot: shop.phone, shopAddressSnapshot: address } : {}),
            totalAmount: edit.total,
            cogsAmount: edit.cogs,
            shopPotentialProfit: edit.shopProfit,
            paidAmount: paidAfter,
            paymentStatus: paymentStatusFor(D(edit.total), paidAfter, current.adjustedAmount),
            invoiceNote: edit.invoiceNote,
            internalNotes: edit.internalNotes,
          },
        });

        // 5. Audit: who, when, why, and the invoice before and after.
        await writeAuditLog(
          {
            actorId: user.id,
            action: "delivery.edit",
            entityType: "delivery",
            entityId: id,
            reason: edit.reason ?? undefined,
            before: {
              revision: current.revision,
              shop: current.shopNameSnapshot,
              date: before.deliveryDate,
              total: current.totalAmount.toFixed(2),
              cogs: current.cogsAmount.toFixed(2),
              paid: current.paidAmount.toFixed(2),
              paymentStatus: current.paymentStatus,
              invoiceNote: current.invoiceNote,
              lines: current.lines.map((l) => ({
                batch: l.batch.batchNumber,
                quantity: l.quantity.toString(),
                distributorPrice: l.distributorUnitPrice.toFixed(2),
                retailPrice: l.shopRetailUnitPrice.toFixed(2),
                unitCost: l.unitCostSnapshot.toFixed(4),
              })),
            },
            after: {
              revision,
              shop: shopChanged ? shop.name : current.shopNameSnapshot,
              date: edit.deliveryDate,
              total: edit.total,
              cogs: edit.cogs,
              invoiceNote: edit.invoiceNote,
              paid: paidAfter.toFixed(2),
              paymentStatus: paymentStatusFor(D(edit.total), paidAfter, current.adjustedAmount),
              adjusted: current.adjustedAmount.toFixed(2),
              ...(replaced.length > 0 ? { receiptsReplaced: replaced.map(({ voided, replacement, take, kept }) => ({ voided, replacement, take, kept })) } : {}),
              lines: edit.lines.map((l) => ({ batch: batches.get(l.batchId)?.number, quantity: l.quantity, distributorPrice: l.distributorPrice, retailPrice: l.retailPrice, unitCost: l.unitCost })),
            },
            ...meta,
          },
          tx,
        );
        return {
          shopIds,
          productIds: [...new Set([...current.lines.map((l) => l.productId), ...edit.lines.map((l) => l.productId)])],
          receiptsReplaced: replaced.length > 0,
        };
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof InsufficientStockError) {
      const batch = await prisma.stockBatch.findUnique({ where: { batchNumber: error.batchNumber }, select: { id: true } });
      const index = submitted.findIndex((l) => l.batchId === batch?.id);
      const message = `Only ${error.available.toString()} left in batch ${error.batchNumber}: stock was just taken by another delivery or adjustment. Nothing was changed.`;
      return index >= 0 ? { fieldErrors: { [`lines.${index}.quantity`]: [message] } } : { error: message };
    }
    if (error instanceof InventoryRuleError || error instanceof DeliveryRuleError) return { error: error.message };
    console.error("[deliveries] edit failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidateDeliveries({ deliveryId: id, productIds: saved.productIds });
  for (const shopId of saved.shopIds) revalidatePath(`/shops/${shopId}`);
  if (saved.receiptsReplaced) revalidatePath("/(app)/payments", "layout");
  redirect(`/deliveries/${id}?notice=${saved.receiptsReplaced ? "delivery-updated-paid-reduced" : "delivery-updated"}`);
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
            orderId: true,
            // Only the current lines hold stock; replaced ones (earlier revisions) already gave it back.
            lines: { where: { replacedAt: null }, orderBy: { lineNo: "asc" }, select: { id: true, batchId: true, productId: true, quantity: true } },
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
        // T132: its order is waiting again for what this delivery no longer delivers.
        if (delivery.orderId) {
          const order = await lockShopOrder(tx, delivery.orderId);
          if (order && order.status !== "CANCELLED") {
            const status = await refreshOrderStatus(tx, order.id, { after: "keep", userId: user.id, invoiceNumber: delivery.invoiceNumber, voided: true });
            await writeAuditLog(
              { actorId: user.id, action: "order.reopen", entityType: "shop_order", entityId: order.id, reason, before: { status: order.status }, after: { status, voidedInvoice: delivery.invoiceNumber }, ...meta },
              tx,
            );
          }
        }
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

// ------------------------------------------------------------ shop orders ---

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Locks a shop order row (after the shop's: the same lock order everywhere). */
async function lockShopOrder(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM ${sqlTable("shop_orders")} WHERE id = ${id}::uuid FOR UPDATE`;
  if (rows.length === 0) return null;
  return tx.shopOrder.findUnique({ where: { id }, select: { id: true, orderNumber: true, shopId: true, status: true } });
}

/**
 * Sets an order's status from its valid deliveries (their current lines) and,
 * after a delivery, the owner's choice for what was delivered short: keep it
 * pending (Partially delivered) or close the order (Delivered). After a void,
 * nothing delivered means Pending again.
 */
async function refreshOrderStatus(tx: Tx, orderId: string, input: { after: "keep" | "close"; userId: string; invoiceNumber: string; voided?: boolean }) {
  const [lines, deliveredLines, posted] = await Promise.all([
    tx.shopOrderLine.findMany({ where: { orderId }, select: { productId: true, quantity: true } }),
    tx.deliveryLine.findMany({ where: { replacedAt: null, delivery: { orderId, status: "POSTED" } }, select: { productId: true, quantity: true } }),
    tx.delivery.count({ where: { orderId, status: "POSTED" } }),
  ]);
  const progress = orderProgress(
    lines.map((l) => ({ productId: l.productId, quantity: l.quantity.toString() })),
    deliveredByProduct(deliveredLines.map((l) => ({ productId: l.productId, quantity: l.quantity.toString() }))),
  );
  const status = input.voided ? statusAfterVoid(posted, progress.complete) : statusAfterDelivery(progress.complete, input.after);
  const closed =
    status === "DELIVERED"
      ? { closedAt: new Date(), closedById: input.userId, closeReason: progress.complete ? null : `The rest is not needed (closed at delivery ${input.invoiceNumber}).` }
      : { closedAt: null, closedById: null, closeReason: null };
  await tx.shopOrder.update({ where: { id: orderId }, data: { status, ...closed } });
  return status;
}
