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
import { balanceOf, changeItem, lockShop, shopItems } from "@/lib/finance/posting";
import { allocateOldestFirst } from "@/lib/finance/rules";
import { completeBlock, splitDeliveryPayment } from "@/lib/orders/rules";
import { listShopPendingOrders } from "@/lib/orders/queries";
import { InsufficientStockError, InventoryRuleError, moveStock } from "@/lib/inventory/posting";
import { reservedByBatch } from "@/lib/inventory/reservations";
import { type DeliveryBatch, listDeliveryBatches } from "./queries";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { paymentStatusFor } from "@/lib/purchases/posting";
import { calendarDateIn, fromDbDate, toDbDate } from "@/lib/time";
import { DeliveryRuleError, recordPaymentAtDelivery, replaceInvoicePayments, voidDeliveryPayments } from "./posting";
import { type DeliveryProductOption, type DeliveryShopOption, searchProductsForDelivery, searchShopsForDelivery } from "./queries";
import { availableForEdit, deliveryEditBlock, deliveryVoidBlock, heldByBatch, invoiceDisplayName, paymentExcess, sameInvoiceContent } from "./rules";
import { type DeliveryBatchInfo, type ValidDeliveryLine, parseDeliveryLines, submittedBatchIds, validateCompletion, validateDelivery } from "./validation";

export type DeliveryFormState = FormState<string>;

type Tx = Prisma.TransactionClient;

const D = (value: string | number | Prisma.Decimal) => new Prisma.Decimal(value);

class FieldErrors extends Error {
  constructor(public errors: Record<string, string[]>) {
    super("validation");
  }
}

/** A second "Complete delivery" of the same order (double click, retry): it opens the delivered invoice. */
class AlreadyDelivered extends Error {}

function revalidateDeliveries(ids: { deliveryId?: string; shopId?: string; productIds?: string[] }) {
  revalidatePath("/deliveries");
  if (ids.deliveryId) revalidatePath(`/(app)/deliveries/[id]`, "layout");
  revalidatePath("/invoices");
  revalidatePath("/orders");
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

/** The chosen shop's orders already waiting for delivery (collect form). */
export async function fetchShopPendingOrders(shopId: string) {
  await verifySession();
  return listShopPendingOrders(typeof shopId === "string" ? shopId : "");
}

// ----------------------------------------------------------------- lines ---

type BatchRow = Awaited<ReturnType<typeof loadBatches>>[number];

/** The submitted (and held) batches, read under their locks. */
async function loadBatches(tx: Tx, batchIds: string[]) {
  return tx.stockBatch.findMany({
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
}

/**
 * The batches as validation sees them. What an order can use of a batch (T135): its remaining
 * stock less what other orders waiting for delivery reserve; editing a delivered invoice, also
 * what that invoice holds (it goes back to the batch on saving).
 */
function batchInfo(rows: BatchRow[], timezone: string, input: { reserved: Map<string, Prisma.Decimal>; held?: Map<string, string> }): Map<string, DeliveryBatchInfo> {
  return new Map(
    rows.map((b) => [
      b.id,
      {
        id: b.id,
        number: b.batchNumber,
        productId: b.productId,
        status: b.status,
        available: D(input.held ? availableForEdit(b.remainingQuantity.toString(), input.held.get(b.id)) : b.remainingQuantity.toString())
          .minus(input.reserved.get(b.id) ?? 0)
          .toString(),
        unitCost: b.unitCost.toFixed(4),
        recommendedPrice: b.recommendedUnitPrice.toFixed(2),
        receivedDay: b.firstReceivedAt ? calendarDateIn(timezone, b.firstReceivedAt) : null,
        product: { nameEn: b.product.nameEn, isActive: b.product.isActive, allowsDecimal: b.product.unit.allowsDecimal },
      },
    ]),
  );
}

/**
 * Saves an invoice's lines (one per batch allocation, with name, price and
 * cost snapshots). A delivered invoice takes each quantity out of exactly its
 * batch (DELIVERY_OUT; refuses, and so rolls back, a batch that no longer holds
 * enough); an order waiting for delivery only reserves it (`takeStock` false,
 * T135). "Use this shop retail price for future sales" updates the batch's
 * default; invoices keep their own price snapshots.
 */
async function saveLines(
  tx: Tx,
  input: {
    deliveryId: string;
    firstLineNo: number;
    revision: number;
    lines: ValidDeliveryLine[];
    rows: BatchRow[];
    day: string;
    number: string;
    reason: string;
    userId: string;
    takeStock: boolean;
  },
  meta: Awaited<ReturnType<typeof getRequestMeta>>,
) {
  let lineNo = input.firstLineNo;
  for (const line of input.lines) {
    const batch = input.rows.find((b) => b.id === line.batchId)!;
    const savedLine = await tx.deliveryLine.create({
      data: {
        deliveryId: input.deliveryId,
        lineNo: ++lineNo,
        revision: input.revision,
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
          { actorId: input.userId, action: "batch.prices.update", entityType: "stock_batch", entityId: batch.id, before: { retailPrice: was }, after: { retailPrice: line.retailPrice, via: input.number }, ...meta },
          tx,
        );
      }
    }
    if (!input.takeStock) continue;
    await moveStock(tx, {
      batchId: line.batchId,
      change: D(line.quantity).negated(),
      type: "DELIVERY_OUT",
      source: { deliveryLineId: savedLine.id },
      day: input.day,
      reason: input.reason,
      userId: input.userId,
    });
  }
}

async function stockErrorState(error: InsufficientStockError, submitted: { batchId: string }[], suffix = ""): Promise<DeliveryFormState> {
  // Another order or adjustment took this stock after the page was loaded.
  const batch = await prisma.stockBatch.findUnique({ where: { batchNumber: error.batchNumber }, select: { id: true } });
  const index = submitted.findIndex((l) => l.batchId === batch?.id);
  const message = `Only ${error.available.toString()} left in batch ${error.batchNumber}: stock was just taken by another delivery or adjustment.${suffix}`;
  return index >= 0 ? { fieldErrors: { [`lines.${index}.quantity`]: [message] } } : { error: message };
}

// --------------------------------------------------------------- collect ---

/**
 * Saves an order collected from a shop (T134 / T135, first visit). In ONE
 * transaction: lock the shop and the chosen batches, validate everything
 * against what each batch can still give (its stock less what other pending
 * orders reserve), number it (ORD- order number and INV- invoice number), save
 * it with shop/product/price/cost snapshots and one line per batch allocation,
 * and audit it. Its lines RESERVE the quantities; no stock is taken and it is
 * not a sale yet: no revenue, cost, profit, payment or shop balance until the
 * delivery is completed. Any failure rolls the whole order back.
 */
export async function collectOrder(_prev: DeliveryFormState, formData: FormData): Promise<DeliveryFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");

  // A resubmitted form (double click, retry, back + submit) opens the order it already saved.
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

    created = await prisma.$transaction(
      async (tx) => {
        // Lock order everywhere: shop, then invoices, then batches in a fixed order (no deadlocks).
        if (isUuid(shopIdInput)) await lockShop(tx, shopIdInput);
        if (batchIds.length > 0) {
          await tx.$queryRaw`SELECT id FROM ${sqlTable("stock_batches")} WHERE id = ANY(${batchIds}::uuid[]) ORDER BY id FOR UPDATE`;
        }
        if (isUuid(requestId)) {
          const already = await tx.delivery.findUnique({ where: { requestId }, select: { id: true, shopId: true } });
          if (already) return { id: already.id, shopId: already.shopId, productIds: [] as string[] };
        }
        const rows = await loadBatches(tx, batchIds);
        const batches = batchInfo(rows, timezone, { reserved: await reservedByBatch(tx, batchIds) });
        const shop = isUuid(shopIdInput)
          ? await tx.shop.findUnique({ where: { id: shopIdInput }, select: { id: true, name: true, ownerName: true, phone: true, address: true, city: true, isActive: true } })
          : null;
        const parsed = validateDelivery(formData, { today, shop, batches });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const order = parsed.value;
        if (!shop) throw new DeliveryRuleError("Choose a valid shop.");

        const orderNumber = await nextDocumentNumber(tx, "SHOP_ORDER", today);
        const invoiceNumber = await nextDocumentNumber(tx, "INVOICE", today);
        const address = [shop.address, shop.city].map((part) => part?.trim()).filter(Boolean).join(", ") || null;
        const saved = await tx.delivery.create({
          data: {
            invoiceNumber,
            orderNumber,
            fulfilmentStatus: "PENDING_DELIVERY",
            shopId: shop.id,
            orderDate: toDbDate(order.deliveryDate),
            deliveryDate: toDbDate(order.deliveryDate),
            shopNameSnapshot: shop.name,
            shopOwnerNameSnapshot: shop.ownerName,
            shopPhoneSnapshot: shop.phone,
            shopAddressSnapshot: address,
            totalAmount: order.total,
            shopPotentialProfit: order.shopProfit,
            cogsAmount: order.cogs,
            paidAmount: 0,
            paymentStatus: "UNPAID",
            invoiceNote: order.invoiceNote,
            internalNotes: order.internalNotes,
            requestId: order.requestId,
            createdById: user.id,
          },
          select: { id: true },
        });
        await saveLines(
          tx,
          {
            deliveryId: saved.id,
            firstLineNo: 0,
            revision: 1,
            lines: order.lines,
            rows,
            day: order.deliveryDate,
            number: orderNumber,
            reason: `${orderNumber} for ${shop.name}`,
            userId: user.id,
            takeStock: false,
          },
          meta,
        );
        await writeAuditLog(
          {
            actorId: user.id,
            action: "order.collect",
            entityType: "delivery",
            entityId: saved.id,
            after: {
              orderNumber,
              invoiceNumber,
              shop: shop.name,
              date: order.deliveryDate,
              estimatedTotal: order.total,
              estimatedCogs: order.cogs,
              stock: "reserved",
              lines: order.lines.map((l) => ({ batch: batches.get(l.batchId)?.number, quantity: l.quantity, distributorPrice: l.distributorPrice, retailPrice: l.retailPrice, unitCost: l.unitCost })),
            },
            ...meta,
          },
          tx,
        );
        return { id: saved.id, shopId: shop.id, productIds: [...new Set(order.lines.map((l) => l.productId))] };
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof InsufficientStockError) return stockErrorState(error, submitted);
    if (error instanceof InventoryRuleError || error instanceof DeliveryRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.delivery.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/deliveries/${existing.id}`);
    }
    console.error("[orders] collect failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidateDeliveries({ deliveryId: created.id, shopId: created.shopId, productIds: created.productIds });
  redirect(`/deliveries/${created.id}?notice=order-collected`);
}

// ---------------------------------------------------- edit and complete ---

/**
 * Saves changes to an order or invoice (T121): same id, same numbers,
 * revision + 1, and (T134) completes an order's delivery. `intent`:
 *   - "save": the changes only;
 *   - "complete" (an order waiting for delivery): any changes, then the
 *     delivery itself, in the same transaction.
 * In ONE transaction (shop(s), then the invoice, then the batches are locked):
 *   1. the current lines' stock goes back to exactly their own batches
 *      (DELIVERY_REVERSAL, dated the old date) and they are marked replaced -
 *      they stay on record as the previous revision;
 *   2. the new lines are saved and take their stock from the chosen batches
 *      (DELIVERY_OUT, dated the new date), checked like a new order with each
 *      batch's quantity including what the invoice held;
 *   3. total, cost of goods, shop margin and payment status are recalculated:
 *      revenue, cost and profit follow the difference, never duplicated;
 *      payments stay as they are unless the new total is below what was paid
 *      (T129: the latest receipts are replaced by smaller ones);
 *   4. completing: the order joins the shop's outstanding (what the shop owed
 *      before it is saved for the payment summary), the money received pays
 *      it first and then the oldest open items (one receipt, one cashbook
 *      entry), and it is marked delivered (once: a second completion opens
 *      the delivered invoice);
 *   5. everything is audited.
 * Any failure rolls everything back. A stale form (changed meanwhile) is refused.
 */
export async function updateDelivery(_prev: DeliveryFormState, formData: FormData): Promise<DeliveryFormState> {
  const { user } = await verifySession();
  const id = String(formData.get("deliveryId") ?? "");
  if (!isUuid(id)) return { error: "This invoice no longer exists." };
  const expectedRevision = Number(formData.get("revision"));
  const stage = String(formData.get("stage") ?? "");
  const intent = String(formData.get("intent") ?? "save") === "complete" ? "complete" : "save";
  const submitted = parseDeliveryLines(String(formData.get("lines") ?? "")) ?? [];
  let saved: { shopIds: string[]; productIds: string[]; receiptsReplaced: boolean; changed: boolean; completed: boolean };
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const shopIdInput = String(formData.get("shopId") ?? "").trim();

    saved = await prisma.$transaction(
      async (tx) => {
        const head = await tx.delivery.findUnique({ where: { id }, select: { shopId: true } });
        if (!head) throw new DeliveryRuleError("This invoice no longer exists.");
        // Lock order everywhere: shop(s), then the invoice, then batches (no deadlocks).
        const shopIds = [...new Set([head.shopId, ...(isUuid(shopIdInput) ? [shopIdInput] : [])])].sort();
        for (const shopId of shopIds) await lockShop(tx, shopId);
        await tx.$queryRaw`SELECT id FROM ${sqlTable("deliveries")} WHERE id = ${id}::uuid FOR UPDATE`;
        const current = await tx.delivery.findUniqueOrThrow({
          where: { id },
          select: {
            invoiceNumber: true,
            orderNumber: true,
            orderDate: true,
            fulfilmentStatus: true,
            status: true,
            revision: true,
            shopId: true,
            deliveryDate: true,
            shopNameSnapshot: true,
            totalAmount: true,
            cogsAmount: true,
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
        const pending = current.fulfilmentStatus === "PENDING_DELIVERY";
        if (intent === "complete" && current.status === "POSTED" && !pending) throw new AlreadyDelivered();
        if (current.status !== "POSTED") {
          throw new DeliveryRuleError(current.orderNumber ? "This order was cancelled, so it can't be changed or delivered." : "This invoice has been voided, so it can't be edited.");
        }
        if (current.revision !== expectedRevision || !shopIds.includes(current.shopId) || (stage === "pending") !== pending) {
          throw new DeliveryRuleError(
            stage === "pending" && !pending
              ? "This order was delivered after you opened it. Reload the page to see the invoice."
              : "This invoice was changed after you opened it. Reload the page to edit the latest version.",
          );
        }
        const number = current.invoiceNumber;
        const label = current.orderNumber ?? number;

        // What the invoice holds now is available to the edit, batch by batch: a delivered invoice's
        // stock goes back on saving; an order waiting for delivery holds a reservation (T135), so
        // only the other orders' reservations count against it.
        const held = heldByBatch(current.lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity.toString() })));
        const batchIds = [...new Set([...held.keys(), ...submittedBatchIds(formData)])].sort();
        if (batchIds.length > 0) {
          await tx.$queryRaw`SELECT id FROM ${sqlTable("stock_batches")} WHERE id = ANY(${batchIds}::uuid[]) ORDER BY id FOR UPDATE`;
        }
        const rows = await loadBatches(tx, batchIds);
        const batches = batchInfo(rows, timezone, pending ? { reserved: await reservedByBatch(tx, batchIds, id) } : { held, reserved: await reservedByBatch(tx, batchIds) });
        const shop = isUuid(shopIdInput)
          ? await tx.shop.findUnique({ where: { id: shopIdInput }, select: { id: true, name: true, ownerName: true, phone: true, address: true, city: true, isActive: true } })
          : null;
        const shopChanged = shopIdInput !== current.shopId;

        const parsed = validateDelivery(formData, {
          today,
          shop,
          batches,
          edit: {
            held: new Set(held.keys()),
            shopUnchanged: !shopChanged,
            pending,
            orderedOn: current.orderNumber && !pending && current.orderDate ? fromDbDate(current.orderDate) : undefined,
          },
        });
        // Completing also checks the delivery and payment fields, so every problem shows at once.
        const completion =
          intent === "complete" && parsed.ok
            ? validateCompletion(formData, {
                orderDay: parsed.value.deliveryDate,
                previousOutstanding: balanceOf(await shopItems(tx, shopIdInput)).toFixed(2),
                total: parsed.value.total,
              })
            : null;
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        if (completion && !completion.ok) throw new FieldErrors(completion.errors);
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
        const changed = !sameInvoiceContent(before, { shopId: shop.id, deliveryDate: edit.deliveryDate, invoiceNote: edit.invoiceNote, internalNotes: edit.internalNotes, lines: edit.lines });
        if (!changed && intent === "save") throw new DeliveryRuleError(pending ? "Nothing changed: the order is the same as before." : "Nothing changed: the invoice is the same as before.");

        let replaced: Awaited<ReturnType<typeof replaceInvoicePayments>> = [];
        let total = current.totalAmount;
        if (changed) {
          const reason = edit.reason || "Changed before delivery";
          // Below what was paid (T129): that much paid money comes off the invoice (receipts replaced below).
          const excess = D(paymentExcess({ newTotal: edit.total, paid: current.paidAmount.toFixed(2), adjusted: current.adjustedAmount.toFixed(2) }));
          const paidAfter = current.paidAmount.minus(excess);
          const revision = current.revision + 1;
          const now = new Date();
          const note = `${label} changed (revision ${revision}): ${reason}`;

          // 1. The current lines become history; a delivered invoice's give their stock back to their
          //    own batches (an order waiting for delivery took none: its reservation simply changes).
          for (const line of pending ? [] : current.lines) {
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

          // 2. The new lines take their stock (delivered) or reserve it (waiting for delivery).
          const lastLine = await tx.deliveryLine.aggregate({ where: { deliveryId: id }, _max: { lineNo: true } });
          await saveLines(
            tx,
            {
              deliveryId: id,
              firstLineNo: lastLine._max.lineNo ?? 0,
              revision,
              lines: edit.lines,
              rows,
              day: edit.deliveryDate,
              number: label,
              reason: `${label} (revision ${revision}) for ${shop.name}`,
              userId: user.id,
              takeStock: !pending,
            },
            meta,
          );

          // 3. Paid above the new total: the latest receipts give up the excess (voided and
          //    replaced by smaller ones, cashbook reversed); otherwise payments stay untouched.
          replaced = excess.greaterThan(0) ? await replaceInvoicePayments(tx, { deliveryId: id, invoiceNumber: number, excess: excess.toFixed(2), reason, day: today, userId: user.id }) : [];
          for (const r of replaced) {
            await writeAuditLog(
              { actorId: user.id, action: "payment.replace", entityType: "customer_payment", entityId: r.voidedId, reason, before: { receipt: r.voided }, after: { replacement: r.replacement, keptAmount: r.kept, offInvoice: r.take, invoice: number, revision }, ...meta },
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
              // Waiting for delivery, the date on the form is the order date (T135).
              ...(pending ? { orderDate: toDbDate(edit.deliveryDate) } : {}),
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
          total = D(edit.total);

          // 5. Audit: who, when, why, and the invoice before and after.
          await writeAuditLog(
            {
              actorId: user.id,
              action: "delivery.edit",
              entityType: "delivery",
              entityId: id,
              reason,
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
                ...(pending ? { pendingDelivery: true } : {}),
                ...(replaced.length > 0 ? { receiptsReplaced: replaced.map(({ voided, replacement, take, kept }) => ({ voided, replacement, take, kept })) } : {}),
                lines: edit.lines.map((l) => ({ batch: batches.get(l.batchId)?.number, quantity: l.quantity, distributorPrice: l.distributorPrice, retailPrice: l.retailPrice, unitCost: l.unitCost })),
              },
              ...meta,
            },
            tx,
          );
        }

        // 6. Complete delivery (T134 / T135): the sale. The reserved stock is taken now from exactly
        //    the order's batches (dated the delivery day), revenue, cost and profit count on that day,
        //    and the order joins the shop's balance with the money received now.
        if (completion?.ok) {
          const block = completeBlock({ status: current.status, fulfilment: current.fulfilmentStatus, orderNumber: current.orderNumber });
          if (block) throw new DeliveryRuleError(block);
          const pay = completion.value;
          const delivering = await tx.deliveryLine.findMany({
            where: { deliveryId: id, replacedAt: null },
            orderBy: { lineNo: "asc" },
            select: { id: true, batchId: true, quantity: true },
          });
          for (const line of delivering) {
            await moveStock(tx, {
              batchId: line.batchId,
              change: line.quantity.negated(),
              type: "DELIVERY_OUT",
              source: { deliveryLineId: line.id },
              day: pay.deliveredOn,
              reason: `${label} delivered to ${shop.name}`,
              userId: user.id,
            });
          }
          // What the shop owed just before this order joins its balance (under its lock; this order is
          // still pending here, so it is not part of it).
          const items = await shopItems(tx, shop.id);
          const previous = balanceOf(items);
          const split = splitDeliveryPayment(pay.amount, total.toFixed(2));
          const older = D(split.toOlder).greaterThan(0) ? allocateOldestFirst(items, split.toOlder) : [];
          if (older === null) throw new DeliveryRuleError("The amount received is more than the shop owes with this order.");
          await tx.delivery.update({
            where: { id },
            data: {
              fulfilmentStatus: "DELIVERED",
              // The sale date: the day it was delivered (T135).
              deliveryDate: toDbDate(pay.deliveredOn),
              deliveredOn: toDbDate(pay.deliveredOn),
              deliveredAt: new Date(),
              deliveredById: user.id,
              previousBalance: previous.toFixed(2),
              receivedAtDelivery: pay.amount,
            },
          });
          let receipt: string | null = null;
          if (D(pay.amount).greaterThan(0) && pay.method) {
            receipt = (
              await recordPaymentAtDelivery(tx, {
                deliveryId: id,
                invoiceNumber: number,
                shopId: shop.id,
                amount: pay.amount,
                onInvoice: split.onInvoice,
                older: older.map((o) => ({ kind: o.kind, id: o.id, amount: o.amount })),
                method: pay.method,
                reference: pay.reference,
                day: pay.deliveredOn,
                userId: user.id,
              })
            ).receiptNumber;
            if (D(split.onInvoice).greaterThan(0)) await changeItem(tx, "invoice", id, { paid: D(split.onInvoice) });
          }
          await writeAuditLog(
            {
              actorId: user.id,
              action: "order.deliver",
              entityType: "delivery",
              entityId: id,
              after: {
                orderNumber: current.orderNumber,
                invoiceNumber: number,
                deliveredOn: pay.deliveredOn,
                total: total.toFixed(2),
                previousBalance: previous.toFixed(2),
                received: pay.amount,
                paidOnInvoice: split.onInvoice,
                paidOlder: older.map((o) => ({ number: o.number, amount: o.amount })),
                method: pay.method,
                receipt,
              },
              ...meta,
            },
            tx,
          );
        }
        return {
          shopIds,
          productIds: [...new Set([...current.lines.map((l) => l.productId), ...edit.lines.map((l) => l.productId)])],
          receiptsReplaced: replaced.length > 0,
          changed,
          completed: Boolean(completion?.ok),
        };
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof AlreadyDelivered) redirect(`/deliveries/${id}?notice=order-already-delivered`);
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof InsufficientStockError) return stockErrorState(error, submitted, " Nothing was changed.");
    if (error instanceof InventoryRuleError || error instanceof DeliveryRuleError) return { error: error.message };
    console.error("[deliveries] edit failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidateDeliveries({ deliveryId: id, productIds: saved.productIds });
  for (const shopId of saved.shopIds) revalidatePath(`/shops/${shopId}`);
  if (saved.receiptsReplaced || saved.completed) revalidatePath("/(app)/payments", "layout");
  const notice = saved.completed ? "order-delivered" : stage === "pending" ? "order-updated" : saved.receiptsReplaced ? "delivery-updated-paid-reduced" : "delivery-updated";
  redirect(`/deliveries/${id}?notice=${notice}`);
}

// ------------------------------------------------------------------ void ---

/**
 * Voids an invoice, or cancels an order before or after delivery
 * (FR-AUD-02, SRS 5.5): every allocation goes back to the SAME batch it came
 * from (DELIVERY_REVERSAL movements), so the sale's revenue, cost and profit
 * leave the reports; payments taken at delivery are voided with a cashbook
 * reversal, and the invoice stays on record marked VOID (cancelled). Nothing
 * is deleted; a second void is refused.
 */
export async function voidDelivery(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Invoice not found." };
  const reason = String(reasonInput ?? "").normalize("NFC").trim();
  if (reason.length < 3) return { ok: false, error: "Enter a reason (at least 3 characters)." };
  if (reason.length > 500) return { ok: false, error: "Keep the reason under 500 characters." };

  let shopId: string;
  let productIds: string[];
  let message: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const result = await prisma.$transaction(
      async (tx) => {
        // Same lock order as payments and balance adjustments: shop, then the invoice.
        const head = await tx.delivery.findUnique({ where: { id }, select: { shopId: true } });
        if (!head) throw new DeliveryRuleError("This invoice no longer exists.");
        await lockShop(tx, head.shopId);
        const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM ${sqlTable("deliveries")} WHERE id = ${id}::uuid FOR UPDATE`;
        if (locked.length === 0) throw new DeliveryRuleError("This invoice no longer exists.");
        const delivery = await tx.delivery.findUniqueOrThrow({
          where: { id },
          select: {
            invoiceNumber: true,
            orderNumber: true,
            fulfilmentStatus: true,
            status: true,
            shopId: true,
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
        if (block) throw new DeliveryRuleError(delivery.orderNumber && delivery.status === "VOIDED" ? "This order has already been cancelled." : block);
        const label = delivery.orderNumber ?? delivery.invoiceNumber;
        const pending = delivery.fulfilmentStatus === "PENDING_DELIVERY";

        // Back to exactly the batches the stock came from. An order waiting for delivery took none
        // (T135): cancelling it just ends its reservation.
        const batchIds = [...new Set(delivery.lines.map((l) => l.batchId))].sort();
        if (!pending) await tx.$queryRaw`SELECT id FROM ${sqlTable("stock_batches")} WHERE id = ANY(${batchIds}::uuid[]) ORDER BY id FOR UPDATE`;
        for (const line of pending ? [] : delivery.lines) {
          await moveStock(tx, {
            batchId: line.batchId,
            change: line.quantity,
            type: "DELIVERY_REVERSAL",
            source: { deliveryLineId: line.id },
            day: today,
            reason: `${label} ${delivery.orderNumber ? "cancelled" : "voided"}: ${reason}`,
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
            action: pending ? "order.cancel" : "delivery.void",
            entityType: "delivery",
            entityId: id,
            reason,
            after: {
              status: "VOIDED",
              orderNumber: delivery.orderNumber,
              pendingDelivery: pending,
              ...(pending ? { reservationReleased: delivery.lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity.toString() })) } : { stockReturned: delivery.lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity.toString() })) }),
              paymentsVoided: voidedReceipts,
            },
            ...meta,
          },
          tx,
        );
        return {
          shopId: delivery.shopId,
          productIds: [...new Set(delivery.lines.map((l) => l.productId))],
          message: pending
            ? `${label} cancelled. Its reserved stock is free again; no sale was recorded.`
            : delivery.orderNumber
              ? `${label} cancelled. Its stock went back to the original batches and the sale was reversed.`
              : `${label} voided. Its stock went back to the original batches.`,
        };
      },
      { timeout: 30_000 },
    );
    shopId = result.shopId;
    productIds = result.productIds;
    message = result.message;
  } catch (error) {
    if (error instanceof DeliveryRuleError || error instanceof InventoryRuleError) return { ok: false, error: error.message };
    console.error("[deliveries] void failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateDeliveries({ deliveryId: id, shopId, productIds });
  revalidatePath("/(app)/payments", "layout");
  return { ok: true, message };
}
