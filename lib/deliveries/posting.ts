import "server-only";

import { nextDocumentNumber } from "@/lib/document-numbers";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { PaymentMethod } from "@/lib/generated/prisma/enums";
import { toDbDate } from "@/lib/time";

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
 * (RCPT number) fully allocated to this invoice plus exactly one money-in
 * cashbook entry (FR-FIN-02, FR-FIN-04).
 */
export async function recordPaymentAtDelivery(
  tx: Tx,
  input: {
    deliveryId: string;
    invoiceNumber: string;
    shopId: string;
    amount: string;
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
  await tx.customerPaymentAllocation.create({ data: { paymentId: payment.id, deliveryId: input.deliveryId, amount: input.amount } });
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
