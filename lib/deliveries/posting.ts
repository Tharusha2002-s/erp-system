import "server-only";

import { nextDocumentNumber } from "@/lib/document-numbers";
import { cashEntry, changeItem, reverseCashEntry } from "@/lib/finance/posting";
import type { ItemKind } from "@/lib/finance/rules";
import { Prisma } from "@/lib/generated/prisma/client";
import type { PaymentMethod } from "@/lib/generated/prisma/enums";
import { toDbDate } from "@/lib/time";
import { paymentReductionPlan } from "./rules";

/**
 * Money side effects of a delivery, written in the caller's transaction so a
 * delivery, its stock movements, its payment and the cashbook entry are saved
 * together or not at all (SRS 7.4 step 12).
 */

type Tx = Prisma.TransactionClient;

/** A business-rule refusal with a message safe to show the owner. */
export class DeliveryRuleError extends Error {}

/**
 * "Amount received now" (SRS 7.4 step 10, FR-PAY-01): a customer payment
 * (RCPT number) plus exactly one money-in cashbook entry (FR-FIN-02, FR-FIN-04).
 * T132: it pays this invoice first (`onInvoice`, up to its total) and any rest
 * the shop's oldest open items (`older`, from allocateOldestFirst), so a shop
 * can settle what it owed before with the same payment. Never more than owed.
 */
export async function recordPaymentAtDelivery(
  tx: Tx,
  input: {
    deliveryId: string;
    invoiceNumber: string;
    shopId: string;
    amount: string;
    /** The part that pays this invoice (the rest pays `older`). Defaults to the whole amount. */
    onInvoice?: string;
    older?: { kind: ItemKind; id: string; amount: string }[];
    method: PaymentMethod;
    reference: string | null;
    day: string;
    userId: string;
  },
): Promise<{ paymentId: string; receiptNumber: string }> {
  const receiptNumber = await nextDocumentNumber(tx, "CUSTOMER_RECEIPT", input.day);
  const payment = await tx.customerPayment.create({
    data: {
      receiptNumber,
      shopId: input.shopId,
      paymentDate: toDbDate(input.day),
      amount: input.amount,
      method: input.method,
      reference: input.reference,
      notes: `Received on delivery ${input.invoiceNumber}`,
      createdById: input.userId,
    },
    select: { id: true },
  });
  const onInvoice = input.onInvoice ?? input.amount;
  if (Number(onInvoice) > 0) await tx.customerPaymentAllocation.create({ data: { paymentId: payment.id, deliveryId: input.deliveryId, amount: onInvoice } });
  for (const item of input.older ?? []) {
    await tx.customerPaymentAllocation.create({
      data: { paymentId: payment.id, amount: item.amount, ...(item.kind === "invoice" ? { deliveryId: item.id } : { balanceAdjustmentId: item.id }) },
    });
    await changeItem(tx, item.kind, item.id, { paid: new Prisma.Decimal(item.amount) });
  }
  await tx.cashbookEntry.create({
    data: {
      entryDate: toDbDate(input.day),
      direction: "IN",
      entryType: "CUSTOMER_PAYMENT",
      amount: input.amount,
      method: input.method,
      description: `${receiptNumber} for ${input.invoiceNumber}`,
      customerPaymentId: payment.id,
      createdById: input.userId,
    },
  });
  return { paymentId: payment.id, receiptNumber };
}

/**
 * Voids the payments that cover ONLY this invoice (those taken at delivery)
 * and reverses their cashbook entries with new money-out rows. The caller has
 * already refused payments shared with other invoices.
 */
export async function voidDeliveryPayments(
  tx: Tx,
  input: {
    payments: { id: string; receiptNumber: string; amount: Prisma.Decimal; method: PaymentMethod; cashbookEntryId: string | null }[];
    invoiceNumber: string;
    reason: string;
    day: string;
    userId: string;
  },
): Promise<string[]> {
  for (const payment of input.payments) {
    await tx.customerPayment.update({
      where: { id: payment.id },
      data: { status: "VOIDED", voidedAt: new Date(), voidedById: input.userId, voidReason: `${input.invoiceNumber} voided: ${input.reason}`.slice(0, 500) },
    });
    if (payment.cashbookEntryId) {
      await tx.cashbookEntry.create({
        data: {
          entryDate: toDbDate(input.day),
          direction: "OUT",
          entryType: "REVERSAL",
          amount: payment.amount,
          method: payment.method,
          description: `Reversal of ${payment.receiptNumber}: ${input.invoiceNumber} voided`,
          reversalOfId: payment.cashbookEntryId,
          createdById: input.userId,
        },
      });
    }
  }
  return input.payments.map((p) => p.receiptNumber);
}

/**
 * An invoice edited below what its shop had paid on it (T129, owner's
 * decision): the paid amount follows the new total. Receipts are never
 * edited, so each receipt that gives up part of its money (latest first,
 * paymentReductionPlan) is voided, its cashbook entry reversed, and a
 * replacement receipt for what remains is issued with the same allocations
 * (this invoice's share smaller), linked by replaces_payment_id, and one
 * money-in cashbook entry. Net effect on cash: minus the excess (handed back
 * to the shop). Other invoices keep exactly what they had. Runs inside the
 * edit's transaction, under the shop and invoice locks.
 */
export async function replaceInvoicePayments(
  tx: Tx,
  input: { deliveryId: string; invoiceNumber: string; excess: string; reason: string; day: string; userId: string },
): Promise<{ voidedId: string; voided: string; replacement: string | null; take: string; kept: string }[]> {
  const payments = await tx.customerPayment.findMany({
    where: { status: "POSTED", allocations: { some: { deliveryId: input.deliveryId } } },
    orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      receiptNumber: true,
      shopId: true,
      paymentDate: true,
      amount: true,
      method: true,
      reference: true,
      allocations: { select: { deliveryId: true, balanceAdjustmentId: true, amount: true } },
      cashbookEntry: { select: { id: true } },
    },
  });
  const onInvoice = (p: (typeof payments)[number]) => p.allocations.find((a) => a.deliveryId === input.deliveryId)?.amount.toFixed(2) ?? "0.00";
  const plan = paymentReductionPlan(payments.map((p) => ({ id: p.id, onInvoice: onInvoice(p) })), input.excess);
  const results: { voidedId: string; voided: string; replacement: string | null; take: string; kept: string }[] = [];
  for (const step of plan) {
    const p = payments.find((x) => x.id === step.id)!;
    const take = new Prisma.Decimal(step.take);
    const kept = p.amount.minus(take);
    await tx.customerPayment.update({
      where: { id: p.id },
      data: {
        status: "VOIDED",
        voidedAt: new Date(),
        voidedById: input.userId,
        voidReason: `${input.invoiceNumber} edited below what was paid; replaced${kept.greaterThan(0) ? "" : " (nothing left)"}: ${input.reason}`.slice(0, 500),
      },
    });
    if (p.cashbookEntry) {
      await reverseCashEntry(tx, p.cashbookEntry.id, { day: input.day, description: `Reversal of ${p.receiptNumber}: ${input.invoiceNumber} edited below what was paid`, userId: input.userId });
    }
    let replacement: string | null = null;
    if (kept.greaterThan(0)) {
      replacement = await nextDocumentNumber(tx, "CUSTOMER_RECEIPT", input.day);
      const created = await tx.customerPayment.create({
        data: {
          receiptNumber: replacement,
          shopId: p.shopId,
          paymentDate: p.paymentDate, // the money was received then; only the amount kept changes
          amount: kept,
          method: p.method,
          reference: p.reference,
          notes: `Replaces ${p.receiptNumber}: ${input.invoiceNumber} edited below what was paid (${input.reason})`.slice(0, 1000),
          replacesPaymentId: p.id,
          createdById: input.userId,
        },
        select: { id: true },
      });
      for (const a of p.allocations) {
        const amount = a.deliveryId === input.deliveryId ? a.amount.minus(take) : a.amount;
        if (amount.greaterThan(0)) {
          await tx.customerPaymentAllocation.create({ data: { paymentId: created.id, deliveryId: a.deliveryId, balanceAdjustmentId: a.balanceAdjustmentId, amount } });
        }
      }
      await cashEntry(tx, {
        day: input.day,
        direction: "IN",
        type: "CUSTOMER_PAYMENT",
        amount: kept,
        method: p.method,
        description: `${replacement} replaces ${p.receiptNumber} (${input.invoiceNumber} edited)`,
        customerPaymentId: created.id,
        userId: input.userId,
      });
    }
    results.push({ voidedId: p.id, voided: p.receiptNumber, replacement, take: step.take, kept: kept.toFixed(2) });
  }
  return results;
}
