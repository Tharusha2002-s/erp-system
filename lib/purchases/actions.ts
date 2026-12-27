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
import type { PaymentMethod, PurchaseStatus } from "@/lib/generated/prisma/enums";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, fromDbDate, toDbDate } from "@/lib/time";
import {
  PurchaseRuleError,
  createPendingBatches,
  deleteLinesAndPendingBatches,
  paidBeforeOf,
  paymentStatusFor,
  recordPaymentAtPurchase,
  settleAsPaidBefore,
  voidPaidBefore,
  voidPurchasePayments,
} from "./posting";
import { getPurchaseFacts } from "./queries";
import { canCancel, canEditDetails, canEditLines, canMarkAlreadyPaid, canPlaceOrder, canUndoAlreadyPaid } from "./rules";
import { type ValidPayment, type ValidPurchase, validatePayment, validatePurchase } from "./validation";

export type PurchaseFormState = FormState<string>;

type Tx = Prisma.TransactionClient;

function revalidatePurchases(id?: string, supplierId?: string) {
  revalidatePath("/purchases");
  if (id) revalidatePath(`/purchases/${id}`);
  if (supplierId) revalidatePath(`/suppliers/${supplierId}`);
  revalidatePath("/suppliers");
  revalidatePath("/dashboard");
}

async function businessToday(): Promise<string> {
  return calendarDateIn((await getBusinessContext()).timezone);
}

/** Row lock: serialises concurrent edits of the same purchase. */
async function lockPurchase(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM ${sqlTable("purchases")} WHERE id = ${id}::uuid FOR UPDATE`;
}

/** Products referenced by the submitted lines (unit rules + snapshots). */
async function loadProducts(formData: FormData) {
  let ids: string[] = [];
  try {
    const parsed: unknown = JSON.parse(String(formData.get("lines") ?? "[]"));
    if (Array.isArray(parsed)) {
      ids = parsed.map((l) => (l as { productId?: unknown })?.productId).filter((v): v is string => typeof v === "string" && isUuid(v));
    }
  } catch {
    // reported by validatePurchase
  }
  const products = await prisma.product.findMany({
    where: { id: { in: [...new Set(ids)] } },
    select: { id: true, nameEn: true, nameSi: true, sku: true, isActive: true, unit: { select: { name: true, allowsDecimal: true } } },
  });
  return new Map(products.map((p) => [p.id, p]));
}

type ProductMap = Awaited<ReturnType<typeof loadProducts>>;

async function writeLines(tx: Tx, purchaseId: string, value: ValidPurchase, products: ProductMap): Promise<void> {
  let lineNo = 0;
  for (const line of value.lines) {
    const product = products.get(line.productId)!;
    await tx.purchaseLine.create({
      data: {
        purchaseId,
        lineNo: ++lineNo,
        productId: line.productId,
        quantity: line.quantity,
        unitCost: line.unitCost,
        recommendedUnitPrice: line.recommendedUnitPrice,
        recommendedRetailPrice: line.recommendedRetailPrice,
        lineTotal: line.lineTotal,
        // Snapshots (FR-SALE-12 / SRS 3.2): later product edits never rewrite this purchase.
        productNameEnSnapshot: product.nameEn,
        productNameSiSnapshot: product.nameSi,
        skuSnapshot: product.sku,
        unitNameSnapshot: product.unit.name,
      },
    });
  }
}

// ------------------------------------------------------ create / edit ---

/**
 * Creates (id = null) or edits a purchase. `intent` "order" places the order
 * (DRAFT -> ORDERED: empty batches + optional payment); "draft" keeps or
 * saves it as a draft. Editing an ORDERED purchase keeps it ordered.
 */
export async function savePurchase(id: string | null, _prev: PurchaseFormState, formData: FormData): Promise<PurchaseFormState> {
  const { user } = await verifySession();
  if (id !== null && !isUuid(id)) return { error: "Purchase not found." };
  const intent = formData.get("intent") === "order" ? "order" : "draft";

  let purchaseId: string;
  let supplierId: string;
  let notice: string;
  try {
    const today = await businessToday();
    const [products, existing] = await Promise.all([
      loadProducts(formData),
      id ? prisma.purchase.findUnique({ where: { id }, select: { supplierId: true, lines: { select: { productId: true } } } }) : null,
    ]);
    if (id && !existing) return { error: "This purchase no longer exists." };
    const alreadyOnPurchase = new Set(existing?.lines.map((l) => l.productId) ?? []);

    const parsed = validatePurchase(formData, {
      today,
      // Inactive products may stay on a purchase they're already on, but can't be added.
      allowsDecimal: (productId) => {
        const product = products.get(productId);
        if (!product || (!product.isActive && !alreadyOnPurchase.has(productId))) return undefined;
        return product.unit.allowsDecimal;
      },
    });
    if (!parsed.ok) return { fieldErrors: parsed.errors };
    const value = parsed.value;

    const supplier = await prisma.supplier.findUnique({ where: { id: value.supplierId }, select: { isActive: true } });
    if (!supplier || (!supplier.isActive && value.supplierId !== existing?.supplierId)) {
      return { fieldErrors: { supplierId: ["Choose an active supplier."] } };
    }

    let payment: ValidPayment | null = null;
    if (intent === "order") {
      // Same rules as placing an order from the detail page: only active
      // suppliers and products can be ordered (drafts may keep inactive ones).
      if (!supplier.isActive) return { fieldErrors: { supplierId: ["The supplier is inactive. Activate it or choose another supplier."] } };
      const inactiveIndex = value.lines.findIndex((l) => !products.get(l.productId)?.isActive);
      if (inactiveIndex >= 0) {
        return { fieldErrors: { [`lines.${inactiveIndex}.productId`]: ["This product is inactive. Remove it or activate it before ordering."] } };
      }
      const checked = validatePayment(formData, value.total);
      if (!checked.ok) return { fieldErrors: checked.errors };
      payment = checked.value;
    }

    const meta = await getRequestMeta();
    supplierId = value.supplierId;
    const result = await prisma.$transaction(
      async (tx) => {
        let status: PurchaseStatus = "DRAFT";
        let previousStatus: PurchaseStatus | null = null;
        let number: string;
        let targetId: string;
        let paidAmount = new Prisma.Decimal(0);
        let adjustedAmount = new Prisma.Decimal(0);

        if (id) {
          await lockPurchase(tx, id);
          const facts = await getPurchaseFacts(tx, id);
          if (!facts) throw new PurchaseRuleError("This purchase no longer exists.");
          const editable = canEditLines(facts);
          if (!editable.allowed) throw new PurchaseRuleError(editable.reason);
          status = facts.status;
          previousStatus = facts.status;
          paidAmount = facts.paidAmount;
          adjustedAmount = facts.adjustedAmount;
          // An "Already paid" purchase (T122) stays fully paid at its new total: its settlement is
          // replaced below. Real payments and supplier credits still can't exceed the total.
          const paidBefore = await paidBeforeOf(tx, id);
          const settled = paidAmount.plus(adjustedAmount).minus(paidBefore);
          if (new Prisma.Decimal(value.total).lessThan(settled)) {
            throw new PurchaseRuleError(`The new total (Rs. ${value.total}) is less than the amount already paid (Rs. ${settled.toFixed(2)}).`);
          }
          if (paidBefore.greaterThan(0)) {
            // Already paid covers whatever real payments and credits don't: the rest of the new total.
            const rest = Prisma.Decimal.max(new Prisma.Decimal(value.total).minus(settled), 0);
            await voidPaidBefore(tx, { purchaseId: id, userId: user.id, reason: "Purchase edited: already paid at the new total" });
            await settleAsPaidBefore(tx, { purchaseId: id, amount: rest, day: value.purchaseDate, userId: user.id });
            adjustedAmount = adjustedAmount.minus(paidBefore).plus(rest);
          }
          const updated = await tx.purchase.update({
            where: { id },
            data: {
              supplierId: value.supplierId,
              purchaseDate: toDbDate(value.purchaseDate),
              supplierInvoiceRef: value.supplierInvoiceRef,
              notes: value.notes,
              totalAmount: value.total,
              adjustedAmount,
              paymentStatus: paymentStatusFor(new Prisma.Decimal(value.total), paidAmount, adjustedAmount),
            },
            select: { purchaseNumber: true },
          });
          number = updated.purchaseNumber;
          targetId = id;
          await deleteLinesAndPendingBatches(tx, id);
        } else {
          number = await nextDocumentNumber(tx, "PURCHASE", today);
          const created = await tx.purchase.create({
            data: {
              purchaseNumber: number,
              supplierId: value.supplierId,
              purchaseDate: toDbDate(value.purchaseDate),
              supplierInvoiceRef: value.supplierInvoiceRef,
              notes: value.notes,
              totalAmount: value.total,
              // A zero-total purchase (free-issue goods only) is already settled.
              paymentStatus: paymentStatusFor(new Prisma.Decimal(value.total), new Prisma.Decimal(0), new Prisma.Decimal(0)),
              status: "DRAFT",
              createdById: user.id,
            },
            select: { id: true },
          });
          targetId = created.id;
        }

        await writeLines(tx, targetId, value, products);

        let action = id ? "purchase.update" : "purchase.create";
        if (status === "ORDERED") {
          // Edited order: fresh empty batches for the new lines.
          await createPendingBatches(tx, targetId, value.supplierId, today);
        } else if (intent === "order") {
          await placeOrderInTx(tx, { id: targetId, number, supplierId: value.supplierId, total: value.total, purchaseDate: value.purchaseDate, payment: payment!, today, userId: user.id });
          status = "ORDERED";
          action = id ? "purchase.update_and_order" : "purchase.create_and_order";
        }

        await writeAuditLog(
          {
            actorId: user.id,
            action,
            entityType: "purchase",
            entityId: targetId,
            after: {
              number,
              status,
              supplierId: value.supplierId,
              purchaseDate: value.purchaseDate,
              total: value.total,
              lines: value.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitCost: l.unitCost })),
              paidNow: intent === "order" && !id ? payment?.amount ?? "0.00" : undefined,
              alreadyPaid: intent === "order" && payment?.alreadyPaid ? true : undefined,
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );
        return { targetId, status, previousStatus };
      },
      { timeout: 30_000 },
    );
    purchaseId = result.targetId;
    notice =
      result.status === "ORDERED" && result.previousStatus !== "ORDERED"
        ? "purchase-ordered" // newly placed (new purchase or draft)
        : id
          ? "purchase-updated"
          : "purchase-draft";
  } catch (error) {
    if (error instanceof PurchaseRuleError) return { error: error.message };
    if (isUniqueViolation(error, "purchase_number")) return { error: "That purchase reference was just used. Please save again." };
    console.error("[purchases] save failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidatePurchases(purchaseId, supplierId);
  redirect(`/purchases/${purchaseId}?notice=${notice}`);
}

/**
 * DRAFT -> ORDERED inside an existing transaction. Payment: an amount paid now
 * (a supplier payment + cashbook entry), nothing (credit), or "Already paid"
 * (T122): settled in full with no payment and no cash.
 */
async function placeOrderInTx(
  tx: Tx,
  input: { id: string; number: string; supplierId: string; total: string; purchaseDate: string; payment: ValidPayment; today: string; userId: string },
): Promise<void> {
  await createPendingBatches(tx, input.id, input.supplierId, input.today);
  const paid = new Prisma.Decimal(input.payment.amount);
  if (paid.greaterThan(0)) {
    await recordPaymentAtPurchase(tx, {
      purchaseId: input.id,
      purchaseNumber: input.number,
      supplierId: input.supplierId,
      amount: input.payment.amount,
      method: input.payment.method as PaymentMethod,
      reference: input.payment.reference,
      paymentDay: input.purchaseDate,
      businessDay: input.today,
      userId: input.userId,
    });
  }
  const adjusted = input.payment.alreadyPaid ? new Prisma.Decimal(input.total) : new Prisma.Decimal(0);
  if (input.payment.alreadyPaid) await settleAsPaidBefore(tx, { purchaseId: input.id, amount: adjusted, day: input.purchaseDate, userId: input.userId });
  await tx.purchase.update({
    where: { id: input.id },
    data: {
      status: "ORDERED",
      paidAmount: paid,
      adjustedAmount: adjusted,
      paymentStatus: paymentStatusFor(new Prisma.Decimal(input.total), paid, adjusted),
    },
  });
}

// --------------------------------------------------------- place order ---

/** Places a saved draft as an order (from the detail page), with optional payment. */
export async function placeOrder(id: string, _prev: PurchaseFormState, formData: FormData): Promise<PurchaseFormState> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { error: "Purchase not found." };
  let supplierId: string;
  try {
    const today = await businessToday();
    const meta = await getRequestMeta();
    supplierId = await prisma.$transaction(
      async (tx) => {
        await lockPurchase(tx, id);
        const purchase = await tx.purchase.findUnique({
          where: { id },
          select: {
            purchaseNumber: true,
            supplierId: true,
            totalAmount: true,
            purchaseDate: true,
            status: true,
            supplier: { select: { isActive: true } },
            lines: { select: { product: { select: { isActive: true, nameEn: true } } } },
          },
        });
        if (!purchase) throw new PurchaseRuleError("This purchase no longer exists.");
        const allowed = canPlaceOrder({ status: purchase.status, hasGrns: false, hasReceipts: false });
        if (!allowed.allowed) throw new PurchaseRuleError(allowed.reason);
        if (purchase.lines.length === 0) throw new PurchaseRuleError("Add at least one product before placing the order.");
        if (!purchase.supplier.isActive) throw new PurchaseRuleError("The supplier is inactive. Activate it or choose another supplier first.");
        const inactive = purchase.lines.find((l) => !l.product.isActive);
        if (inactive) throw new PurchaseRuleError(`${inactive.product.nameEn} is inactive. Remove it or activate it first.`);

        const payment = validatePayment(formData, purchase.totalAmount.toFixed(2));
        if (!payment.ok) throw new FieldErrors(payment.errors);

        await placeOrderInTx(tx, {
          id,
          number: purchase.purchaseNumber,
          supplierId: purchase.supplierId,
          total: purchase.totalAmount.toFixed(2),
          purchaseDate: purchase.purchaseDate.toISOString().slice(0, 10),
          payment: payment.value,
          today,
          userId: user.id,
        });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "purchase.order",
            entityType: "purchase",
            entityId: id,
            before: { status: "DRAFT" },
            after: { status: "ORDERED", paidNow: payment.value.amount, alreadyPaid: payment.value.alreadyPaid || undefined },
            ...meta,
          },
          tx,
        );
        return purchase.supplierId;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof PurchaseRuleError) return { error: error.message };
    console.error("[purchases] place order failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidatePurchases(id, supplierId);
  redirect(`/purchases/${id}?notice=purchase-ordered`);
}

class FieldErrors extends Error {
  constructor(public errors: Record<string, string[]>) {
    super("validation");
  }
}

// -------------------------------------------------------------- cancel ---

export async function cancelPurchase(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Purchase not found." };
  const reason = String(reasonInput ?? "").normalize("NFC").trim();
  if (reason.length < 3) return { ok: false, error: "Enter a reason for cancelling (at least 3 characters)." };
  if (reason.length > 500) return { ok: false, error: "Keep the reason under 500 characters." };

  let supplierId: string;
  let voidedPayments: string[] = [];
  try {
    const today = await businessToday();
    const meta = await getRequestMeta();
    supplierId = await prisma.$transaction(
      async (tx) => {
        await lockPurchase(tx, id);
        const facts = await getPurchaseFacts(tx, id);
        if (!facts) throw new PurchaseRuleError("This purchase no longer exists.");
        const allowed = canCancel(facts);
        if (!allowed.allowed) throw new PurchaseRuleError(allowed.reason);
        // Its own "Already paid" settlement (T122) is voided with it; other supplier adjustments block.
        const paidBefore = await paidBeforeOf(tx, id);
        if (facts.adjustedAmount.minus(paidBefore).greaterThan(0)) throw new PurchaseRuleError("This purchase has supplier adjustments. Void them first.");

        const purchase = await tx.purchase.findUniqueOrThrow({ where: { id }, select: { supplierId: true, status: true, purchaseNumber: true, totalAmount: true } });
        if (purchase.status === "ORDERED") {
          voidedPayments = await voidPurchasePayments(tx, { purchaseId: id, userId: user.id, reason: `Purchase ${purchase.purchaseNumber} cancelled: ${reason}`, businessDay: today });
          const lineIds = (await tx.purchaseLine.findMany({ where: { purchaseId: id }, select: { id: true } })).map((l) => l.id);
          await tx.stockBatch.updateMany({ where: { purchaseLineId: { in: lineIds }, status: "PENDING_RECEIPT" }, data: { status: "VOIDED" } });
        }
        if (paidBefore.greaterThan(0)) await voidPaidBefore(tx, { purchaseId: id, userId: user.id, reason: `Purchase ${purchase.purchaseNumber} cancelled: ${reason}` });
        await tx.purchase.update({
          where: { id },
          data: {
            status: "CANCELLED",
            paidAmount: 0,
            adjustedAmount: 0,
            paymentStatus: paymentStatusFor(purchase.totalAmount, new Prisma.Decimal(0), new Prisma.Decimal(0)),
            voidedAt: new Date(),
            voidedById: user.id,
            voidReason: reason,
          },
        });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "purchase.cancel",
            entityType: "purchase",
            entityId: id,
            reason,
            before: { status: purchase.status },
            after: { status: "CANCELLED", voidedPayments, alreadyPaidVoided: paidBefore.greaterThan(0) ? paidBefore.toFixed(2) : undefined },
            ...meta,
          },
          tx,
        );
        return purchase.supplierId;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof PurchaseRuleError) return { ok: false, error: error.message };
    console.error("[purchases] cancel failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePurchases(id, supplierId);
  return {
    ok: true,
    message: voidedPayments.length ? `Purchase cancelled. Payment ${voidedPayments.join(", ")} was voided and reversed in the cashbook.` : "Purchase cancelled.",
  };
}

// -------------------------------------------------------- already paid ---

/**
 * Marks what is still owed on a placed or received purchase as already paid
 * before it was recorded in the ERP (T122; e.g. existing stock entered on
 * credit): one PAID_BEFORE_SYSTEM settlement for the outstanding amount. No
 * supplier payment, cash, Money Out or cashbook entry; real payments already
 * made stay as they are.
 */
export async function markPurchaseAlreadyPaid(id: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Purchase not found." };
  let supplierId: string;
  let settled: Prisma.Decimal;
  try {
    const meta = await getRequestMeta();
    const result = await prisma.$transaction(
      async (tx) => {
        await lockPurchase(tx, id);
        const p = await tx.purchase.findUnique({
          where: { id },
          select: { purchaseNumber: true, supplierId: true, status: true, purchaseDate: true, totalAmount: true, paidAmount: true, adjustedAmount: true, paymentStatus: true },
        });
        if (!p) throw new PurchaseRuleError("This purchase no longer exists.");
        const outstanding = p.totalAmount.minus(p.paidAmount).minus(p.adjustedAmount);
        const allowed = canMarkAlreadyPaid({ status: p.status, outstanding: outstanding.toFixed(2) });
        if (!allowed.allowed) throw new PurchaseRuleError(allowed.reason);
        await settleAsPaidBefore(tx, { purchaseId: id, amount: outstanding, day: fromDbDate(p.purchaseDate), userId: user.id });
        const adjusted = p.adjustedAmount.plus(outstanding);
        const paymentStatus = paymentStatusFor(p.totalAmount, p.paidAmount, adjusted);
        await tx.purchase.update({ where: { id }, data: { adjustedAmount: adjusted, paymentStatus } });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "purchase.mark_already_paid",
            entityType: "purchase",
            entityId: id,
            before: { paymentStatus: p.paymentStatus, outstanding: outstanding.toFixed(2) },
            after: { paymentStatus, alreadyPaid: outstanding.toFixed(2), outstanding: "0.00" },
            ...meta,
          },
          tx,
        );
        return { supplierId: p.supplierId, settled: outstanding };
      },
      { timeout: 30_000 },
    );
    supplierId = result.supplierId;
    settled = result.settled;
  } catch (error) {
    if (error instanceof PurchaseRuleError) return { ok: false, error: error.message };
    console.error("[purchases] mark already paid failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePurchases(id, supplierId);
  revalidatePath("/payments", "layout");
  return { ok: true, message: `Marked as already paid: Rs. ${settled.toFixed(2)} settled with no cash payment. Nothing is owed on this purchase.` };
}

/** Undoes "Already paid": the settlement is voided and the purchase owes its supplier that amount again. */
export async function undoPurchaseAlreadyPaid(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Purchase not found." };
  const reason = String(reasonInput ?? "").normalize("NFC").trim();
  if (reason.length < 3) return { ok: false, error: "Enter a reason (at least 3 characters)." };
  if (reason.length > 500) return { ok: false, error: "Keep the reason under 500 characters." };
  let supplierId: string;
  let restored: Prisma.Decimal;
  try {
    const meta = await getRequestMeta();
    const result = await prisma.$transaction(
      async (tx) => {
        await lockPurchase(tx, id);
        const p = await tx.purchase.findUnique({
          where: { id },
          select: { supplierId: true, status: true, totalAmount: true, paidAmount: true, adjustedAmount: true, paymentStatus: true },
        });
        if (!p) throw new PurchaseRuleError("This purchase no longer exists.");
        const allowed = canUndoAlreadyPaid({ status: p.status, paidBefore: (await paidBeforeOf(tx, id)).toFixed(2) });
        if (!allowed.allowed) throw new PurchaseRuleError(allowed.reason);
        const voided = await voidPaidBefore(tx, { purchaseId: id, userId: user.id, reason: `Already paid removed: ${reason}` });
        const adjusted = p.adjustedAmount.minus(voided);
        const paymentStatus = paymentStatusFor(p.totalAmount, p.paidAmount, adjusted);
        await tx.purchase.update({ where: { id }, data: { adjustedAmount: adjusted, paymentStatus } });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "purchase.undo_already_paid",
            entityType: "purchase",
            entityId: id,
            reason,
            before: { paymentStatus: p.paymentStatus, alreadyPaid: voided.toFixed(2) },
            after: { paymentStatus, outstanding: p.totalAmount.minus(p.paidAmount).minus(adjusted).toFixed(2) },
            ...meta,
          },
          tx,
        );
        return { supplierId: p.supplierId, restored: voided };
      },
      { timeout: 30_000 },
    );
    supplierId = result.supplierId;
    restored = result.restored;
  } catch (error) {
    if (error instanceof PurchaseRuleError) return { ok: false, error: error.message };
    console.error("[purchases] undo already paid failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidatePurchases(id, supplierId);
  revalidatePath("/payments", "layout");
  return { ok: true, message: `Already paid removed: Rs. ${restored.toFixed(2)} is owed to the supplier again.` };
}

// --------------------------------------------------- details-only edit ---

/** Notes and supplier invoice reference: editable at any status except cancelled. */
export async function updatePurchaseDetails(id: string, _prev: PurchaseFormState, formData: FormData): Promise<PurchaseFormState> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { error: "Purchase not found." };
  const supplierInvoiceRef = String(formData.get("supplierInvoiceRef") ?? "").normalize("NFC").trim();
  const notes = String(formData.get("notes") ?? "").normalize("NFC").trim();
  const errors: Record<string, string[]> = {};
  if (supplierInvoiceRef.length > 100) errors.supplierInvoiceRef = ["Use 100 characters or fewer."];
  if (notes.length > 2000) errors.notes = ["Use 2,000 characters or fewer."];
  if (Object.keys(errors).length) return { fieldErrors: errors };

  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await lockPurchase(tx, id);
      const facts = await getPurchaseFacts(tx, id);
      if (!facts) throw new PurchaseRuleError("This purchase no longer exists.");
      const allowed = canEditDetails(facts);
      if (!allowed.allowed) throw new PurchaseRuleError(allowed.reason);
      const before = await tx.purchase.findUniqueOrThrow({ where: { id }, select: { supplierInvoiceRef: true, notes: true } });
      await tx.purchase.update({ where: { id }, data: { supplierInvoiceRef: supplierInvoiceRef || null, notes: notes || null } });
      await writeAuditLog(
        { actorId: user.id, action: "purchase.update_details", entityType: "purchase", entityId: id, before, after: { supplierInvoiceRef: supplierInvoiceRef || null, notes: notes || null }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof PurchaseRuleError) return { error: error.message };
    console.error("[purchases] details update failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidatePurchases(id);
  redirect(`/purchases/${id}?notice=purchase-updated`);
}

// ------------------------------------------------------ product search ---

export type ProductOption = {
  id: string;
  nameEn: string;
  nameSi: string | null;
  sku: string | null;
  unit: string;
  allowsDecimal: boolean;
  lastUnitCost: string | null;
  /** Shop retail price on the last purchase of this product (null if it had none). */
  lastRetailPrice: string | null;
};

/**
 * Active products for the purchase form (English, Sinhala or code), with the
 * most recent buying and recommended prices as hints (same supplier first).
 */
export async function searchPurchaseProducts(query: string, supplierId: string | null): Promise<ProductOption[]> {
  await verifySession();
  const q = String(query ?? "").normalize("NFC").trim().slice(0, 100);
  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      ...(q
        ? {
            OR: [
              { nameEn: { contains: q, mode: "insensitive" } },
              { nameSi: { contains: q } },
              { sku: { contains: q.toUpperCase() } },
            ],
          }
        : {}),
    },
    orderBy: { nameEn: "asc" },
    take: 20,
    select: { id: true, nameEn: true, nameSi: true, sku: true, unit: { select: { symbol: true, allowsDecimal: true } } },
  });
  const ids = products.map((p) => p.id);
  const committed = { status: { in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] as PurchaseStatus[] } };
  const recent = ids.length
    ? await prisma.purchaseLine.findMany({
        where: { productId: { in: ids }, purchase: committed },
        orderBy: [{ purchase: { purchaseDate: "desc" } }, { purchase: { createdAt: "desc" } }],
        select: { productId: true, unitCost: true, recommendedRetailPrice: true, purchase: { select: { supplierId: true } } },
        take: 500,
      })
    : [];
  const latest = new Map<string, (typeof recent)[number]>();
  for (const line of recent) {
    const current = latest.get(line.productId);
    const sameSupplier = supplierId && line.purchase.supplierId === supplierId;
    if (!current || (sameSupplier && current.purchase.supplierId !== supplierId)) latest.set(line.productId, line);
  }
  return products.map((p) => {
    const last = latest.get(p.id);
    return {
      id: p.id,
      nameEn: p.nameEn,
      nameSi: p.nameSi,
      sku: p.sku,
      unit: p.unit.symbol,
      allowsDecimal: p.unit.allowsDecimal,
      lastUnitCost: last ? last.unitCost.toString() : null,
      lastRetailPrice: last?.recommendedRetailPrice ? last.recommendedRetailPrice.toFixed(2) : null,
    };
  });
}
