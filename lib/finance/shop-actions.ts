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
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, toDbDate } from "@/lib/time";
import { FinanceRuleError, balanceOf, cashEntry, changeItem, itemKey, lockShop, parseItemKey, reverseCashEntry, shopItems } from "./posting";
import { ADJUSTMENT_TYPE_LABEL, allocateOldestFirst } from "./rules";
import { type PayableItem, reasonOf, validatePayment, validateShopAdjustment } from "./validation";

export type FinanceFormState = FormState<string>;

const D = (value: string | number | Prisma.Decimal) => new Prisma.Decimal(value);

class FieldErrors extends Error {
  constructor(public errors: Record<string, string[]>) {
    super("validation");
  }
}

function revalidateShopFinance(shopId: string) {
  revalidatePath("/(app)/payments", "layout");
  revalidatePath("/shops");
  revalidatePath(`/shops/${shopId}`);
  revalidatePath("/deliveries");
  revalidatePath("/(app)/deliveries/[id]", "layout");
  revalidatePath("/invoices");
  revalidatePath("/reports");
  revalidatePath("/dashboard");
}

// ------------------------------------------------------------- payments ---

/**
 * Records a payment from a shop (SRS 7.6) split across the chosen invoices
 * and balance increases. In ONE transaction with the shop locked: re-read the
 * items, validate every part against what is still outstanding, number the
 * receipt (RCPT), save the payment and its allocations, update each item's
 * paid amount and status, and write exactly one money-in cashbook entry.
 */
export async function createShopPayment(_prev: FinanceFormState, formData: FormData): Promise<FinanceFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  if (isUuid(requestId)) {
    const existing = await prisma.customerPayment.findUnique({ where: { requestId }, select: { id: true } });
    if (existing) redirect(`/payments/received/${existing.id}`);
  }
  const shopId = String(formData.get("shopId") ?? "");
  if (!isUuid(shopId)) return { fieldErrors: { shopId: ["Choose the shop."] } };

  let paymentId: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    paymentId = await prisma.$transaction(
      async (tx) => {
        const shop = await lockShop(tx, shopId);
        if (isUuid(requestId)) {
          const already = await tx.customerPayment.findUnique({ where: { requestId }, select: { id: true } });
          if (already) return already.id;
        }
        const items = await shopItems(tx, shopId);
        const open = new Map<string, PayableItem>(
          items.filter((i) => D(i.outstanding).greaterThan(0)).map((i) => [itemKey(i.kind, i.id), { key: itemKey(i.kind, i.id), number: i.number, day: i.day, outstanding: i.outstanding }]),
        );
        const parsed = validatePayment(formData, { today, partyField: "shopId", party: shop, items: open, itemNoun: "invoice" });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const p = parsed.value;

        const receiptNumber = await nextDocumentNumber(tx, "CUSTOMER_RECEIPT", today);
        const payment = await tx.customerPayment.create({
          data: { receiptNumber, shopId, paymentDate: toDbDate(p.date), amount: p.amount, method: p.method, reference: p.reference, notes: p.notes, requestId: p.requestId, createdById: user.id },
          select: { id: true },
        });
        const numbers: string[] = [];
        for (const a of p.allocations) {
          const { kind, id } = parseItemKey(a.key);
          await tx.customerPaymentAllocation.create({
            data: { paymentId: payment.id, amount: a.amount, ...(kind === "invoice" ? { deliveryId: id } : { balanceAdjustmentId: id }) },
          });
          await changeItem(tx, kind, id, { paid: D(a.amount) });
          numbers.push(open.get(a.key)!.number);
        }
        await cashEntry(tx, {
          day: p.date,
          direction: "IN",
          type: "CUSTOMER_PAYMENT",
          amount: p.amount,
          method: p.method,
          description: `${receiptNumber} from ${shop!.name} (${numbers.join(", ")})`,
          customerPaymentId: payment.id,
          userId: user.id,
        });
        await writeAuditLog(
          {
            actorId: user.id,
            action: "payment.shop.create",
            entityType: "customer_payment",
            entityId: payment.id,
            after: { receiptNumber, shop: shop!.name, amount: p.amount, method: p.method, date: p.date, allocations: p.allocations.map((a) => ({ item: open.get(a.key)!.number, amount: a.amount })) },
            ...meta,
          },
          tx,
        );
        return payment.id;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof FinanceRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.customerPayment.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/payments/received/${existing.id}`);
    }
    console.error("[payments] shop payment failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateShopFinance(shopId);
  redirect(`/payments/received/${paymentId}?notice=payment-recorded`);
}

/**
 * Voids a shop payment (FR-AUD-02): its allocations stop counting (each
 * item's paid amount goes back), the payment stays on record as VOIDED and
 * its cashbook entry is reversed with a money-out row. Once only.
 */
export async function voidShopPayment(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Payment not found." };
  const reason = reasonOf(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  let shopId: string;
  let number: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const head = await prisma.customerPayment.findUnique({ where: { id }, select: { shopId: true } });
    if (!head) return { ok: false, error: "Payment not found." };
    shopId = head.shopId;
    number = await prisma.$transaction(
      async (tx) => {
        await lockShop(tx, head.shopId);
        const payment = await tx.customerPayment.findUniqueOrThrow({
          where: { id },
          select: { receiptNumber: true, status: true, allocations: { select: { deliveryId: true, balanceAdjustmentId: true, amount: true } }, cashbookEntry: { select: { id: true } } },
        });
        if (payment.status === "VOIDED") throw new FinanceRuleError("This payment has already been voided.");
        for (const a of payment.allocations) {
          await changeItem(tx, a.deliveryId ? "invoice" : "increase", (a.deliveryId ?? a.balanceAdjustmentId)!, { paid: a.amount.negated() });
        }
        await tx.customerPayment.update({ where: { id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: user.id, voidReason: reason } });
        if (payment.cashbookEntry) await reverseCashEntry(tx, payment.cashbookEntry.id, { day: today, description: `Reversal of ${payment.receiptNumber}: ${reason}`, userId: user.id });
        await writeAuditLog({ actorId: user.id, action: "payment.shop.void", entityType: "customer_payment", entityId: id, reason, after: { status: "VOIDED" }, ...meta }, tx);
        return payment.receiptNumber;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FinanceRuleError) return { ok: false, error: error.message };
    console.error("[payments] void shop payment failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateShopFinance(shopId);
  return { ok: true, message: `${number} voided. The invoices it paid are outstanding again.` };
}

// ---------------------------------------------------------- adjustments ---

/**
 * Manual change to a shop's outstanding balance (Stage 9 brief, section 6).
 * In ONE transaction with the shop locked: compute the balance from the
 * shop's items, validate, number it (SBA), save it with balance before and
 * after, and for a REDUCTION apply it to the open items oldest first. Never
 * touches the cashbook: an adjustment is not money received or paid.
 */
export async function createShopAdjustment(_prev: FinanceFormState, formData: FormData): Promise<FinanceFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  if (isUuid(requestId)) {
    const existing = await prisma.shopBalanceAdjustment.findUnique({ where: { requestId }, select: { id: true } });
    if (existing) redirect(`/payments/adjustments/${existing.id}`);
  }
  const shopId = String(formData.get("shopId") ?? "");
  if (!isUuid(shopId)) return { fieldErrors: { shopId: ["Choose the shop."] } };

  let adjustmentId: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    adjustmentId = await prisma.$transaction(
      async (tx) => {
        const shop = await lockShop(tx, shopId);
        if (isUuid(requestId)) {
          const already = await tx.shopBalanceAdjustment.findUnique({ where: { requestId }, select: { id: true } });
          if (already) return already.id;
        }
        const items = await shopItems(tx, shopId);
        const balance = balanceOf(items).toFixed(2);
        const parsed = validateShopAdjustment(formData, { today, shop, balance });
        if (!parsed.ok) throw new FieldErrors(parsed.errors);
        const a = parsed.value;
        // A form opened before another change is refused if the owner saw a different balance.
        const seen = String(formData.get("expectedBalance") ?? "");
        if (seen && (!/^-?\d{1,12}(\.\d{1,2})?$/.test(seen) || D(seen).toFixed(2) !== balance)) {
          throw new FieldErrors({ amount: [`The balance changed to Rs. ${balance} while this form was open. Check the amount and save again.`] });
        }

        const adjustmentNumber = await nextDocumentNumber(tx, "SHOP_ADJUSTMENT", today);
        const created = await tx.shopBalanceAdjustment.create({
          data: {
            adjustmentNumber,
            shopId,
            shopNameSnapshot: shop!.name,
            adjustmentDate: toDbDate(a.date),
            direction: a.direction,
            type: a.type,
            amount: a.amount,
            balanceBefore: a.balanceBefore,
            balanceAfter: a.balanceAfter,
            reason: a.reason,
            notes: a.notes,
            requestId: a.requestId,
            createdById: user.id,
          },
          select: { id: true },
        });
        let applied: { item: string; amount: string }[] = [];
        if (a.direction === "REDUCTION") {
          const plan = allocateOldestFirst(items, a.amount);
          if (!plan) throw new FinanceRuleError("The reduction is more than the shop owes.");
          for (const part of plan) {
            await tx.shopAdjustmentAllocation.create({
              data: { adjustmentId: created.id, amount: part.amount, ...(part.kind === "invoice" ? { deliveryId: part.id } : { itemAdjustmentId: part.id }) },
            });
            await changeItem(tx, part.kind, part.id, { adjusted: D(part.amount) });
          }
          applied = plan.map((p) => ({ item: p.number, amount: p.amount }));
        }
        await writeAuditLog(
          {
            actorId: user.id,
            action: "shop.balance.adjust",
            entityType: "shop_balance_adjustment",
            entityId: created.id,
            reason: a.reason,
            after: { adjustmentNumber, shop: shop!.name, direction: a.direction, type: a.type, amount: a.amount, before: a.balanceBefore, after: a.balanceAfter, applied },
            ...meta,
          },
          tx,
        );
        return created.id;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof FinanceRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.shopBalanceAdjustment.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/payments/adjustments/${existing.id}`);
    }
    console.error("[payments] adjustment failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateShopFinance(shopId);
  redirect(`/payments/adjustments/${adjustmentId}?notice=adjustment-saved`);
}

/**
 * Reverses an adjustment with a new REVERSAL record (never deleting the
 * original). A reduction's applications are undone on the same items; an
 * increase can be reversed only while nothing has been paid or reduced
 * against it. Each adjustment can be reversed once.
 */
export async function reverseShopAdjustment(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Adjustment not found." };
  const reason = reasonOf(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  let shopId: string;
  let number: string;
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const head = await prisma.shopBalanceAdjustment.findUnique({ where: { id }, select: { shopId: true } });
    if (!head) return { ok: false, error: "Adjustment not found." };
    shopId = head.shopId;
    number = await prisma.$transaction(
      async (tx) => {
        const shop = await lockShop(tx, head.shopId);
        const original = await tx.shopBalanceAdjustment.findUniqueOrThrow({
          where: { id },
          select: {
            adjustmentNumber: true,
            type: true,
            direction: true,
            amount: true,
            paidAmount: true,
            adjustedAmount: true,
            reversedBy: { select: { adjustmentNumber: true } },
            allocations: { select: { deliveryId: true, itemAdjustmentId: true, amount: true } },
          },
        });
        if (original.type === "REVERSAL") throw new FinanceRuleError("A reversal can't be reversed. Record a new adjustment instead.");
        if (original.reversedBy) throw new FinanceRuleError(`This adjustment has already been reversed by ${original.reversedBy.adjustmentNumber}.`);
        if (original.direction === "INCREASE" && (original.paidAmount.greaterThan(0) || original.adjustedAmount.greaterThan(0))) {
          throw new FinanceRuleError("Payments or reductions have been applied to this increase. Void or reverse them first.");
        }
        const before = balanceOf(await shopItems(tx, head.shopId));
        const after = original.direction === "INCREASE" ? before.minus(original.amount) : before.plus(original.amount);
        if (after.isNegative()) throw new FinanceRuleError("Reversing this would make the balance negative.");

        if (original.direction === "REDUCTION") {
          for (const part of original.allocations) {
            await changeItem(tx, part.deliveryId ? "invoice" : "increase", (part.deliveryId ?? part.itemAdjustmentId)!, { adjusted: part.amount.negated() });
          }
        }
        const reversalNumber = await nextDocumentNumber(tx, "SHOP_ADJUSTMENT", today);
        const reversal = await tx.shopBalanceAdjustment.create({
          data: {
            adjustmentNumber: reversalNumber,
            shopId: head.shopId,
            shopNameSnapshot: shop!.name,
            adjustmentDate: toDbDate(today),
            direction: original.direction === "INCREASE" ? "REDUCTION" : "INCREASE",
            type: "REVERSAL",
            amount: original.amount,
            balanceBefore: before,
            balanceAfter: after,
            reason: `Reverses ${original.adjustmentNumber} (${ADJUSTMENT_TYPE_LABEL[original.type]}): ${reason}`.slice(0, 500),
            reversalOfId: id,
            createdById: user.id,
          },
          select: { id: true },
        });
        await writeAuditLog(
          { actorId: user.id, action: "shop.balance.reverse", entityType: "shop_balance_adjustment", entityId: reversal.id, reason, after: { reverses: original.adjustmentNumber, number: reversalNumber, before: before.toFixed(2), after: after.toFixed(2) }, ...meta },
          tx,
        );
        return reversalNumber;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FinanceRuleError) return { ok: false, error: error.message };
    if (isUniqueViolation(error, "reversal_of_id")) return { ok: false, error: "This adjustment has already been reversed." };
    console.error("[payments] adjustment reversal failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateShopFinance(shopId);
  return { ok: true, message: `Adjustment reversed by ${number}.` };
}
