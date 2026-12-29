import "server-only";

import { sqlTable } from "@/lib/db/sql";
import { Prisma } from "@/lib/generated/prisma/client";
import type { CashDirection, CashbookEntryType, PaymentMethod } from "@/lib/generated/prisma/enums";
import { paymentStatusFor } from "@/lib/purchases/posting";
import { fromDbDate, toDbDate } from "@/lib/time";
import type { ItemKind, OpenItem } from "./rules";

/**
 * Posting primitives for payments, balance adjustments and the cashbook.
 * Every function runs inside the caller's transaction.
 *
 * Concurrency: every change to a shop's balance (payment, adjustment,
 * reversal, payment void, delivery void) first locks the SHOP row; supplier
 * payments lock the SUPPLIER row. Balances are then read and written while no
 * other balance change for that party can interleave.
 */

type Tx = Prisma.TransactionClient;
const D = (value: string | number | Prisma.Decimal) => new Prisma.Decimal(value);

export class FinanceRuleError extends Error {}

/**
 * Invoices that count in what shops owe (T134): posted and delivered. An order
 * collected but not yet delivered is already a sale (stock, revenue, profit),
 * but it is not owed and can't be paid until it is delivered.
 */
export const RECEIVABLE_INVOICE = { status: "POSTED", fulfilmentStatus: "DELIVERED" } as const;

export async function lockShop(tx: Tx, shopId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM ${sqlTable("shops")} WHERE id = ${shopId}::uuid FOR UPDATE`;
  if (rows.length === 0) return null;
  return tx.shop.findUnique({ where: { id: shopId }, select: { id: true, name: true, isActive: true } });
}

export async function lockSupplier(tx: Tx, supplierId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM ${sqlTable("suppliers")} WHERE id = ${supplierId}::uuid FOR UPDATE`;
  if (rows.length === 0) return null;
  return tx.supplier.findUnique({ where: { id: supplierId }, select: { id: true, name: true, isActive: true } });
}

// ------------------------------------------------------- shop open items ---

/**
 * Every receivable item of a shop with its outstanding (0 included). An order
 * waiting for delivery (T134) is not one yet: it joins when it is delivered.
 */
export async function shopItems(tx: Tx, shopId: string): Promise<OpenItem[]> {
  const [invoices, increases] = await Promise.all([
    tx.delivery.findMany({
      where: { shopId, ...RECEIVABLE_INVOICE },
      select: { id: true, invoiceNumber: true, deliveryDate: true, createdAt: true, totalAmount: true, paidAmount: true, adjustedAmount: true },
    }),
    tx.shopBalanceAdjustment.findMany({
      where: { shopId, direction: "INCREASE", type: { not: "REVERSAL" }, reversedBy: { is: null } },
      select: { id: true, adjustmentNumber: true, adjustmentDate: true, createdAt: true, amount: true, paidAmount: true, adjustedAmount: true },
    }),
  ]);
  return [
    ...invoices.map((d) => ({
      kind: "invoice" as const,
      id: d.id,
      number: d.invoiceNumber,
      day: fromDbDate(d.deliveryDate),
      createdAt: d.createdAt.toISOString(),
      amount: d.totalAmount.toFixed(2),
      outstanding: d.totalAmount.minus(d.paidAmount).minus(d.adjustedAmount).toFixed(2),
    })),
    ...increases.map((a) => ({
      kind: "increase" as const,
      id: a.id,
      number: a.adjustmentNumber,
      day: fromDbDate(a.adjustmentDate),
      createdAt: a.createdAt.toISOString(),
      amount: a.amount.toFixed(2),
      outstanding: a.amount.minus(a.paidAmount).minus(a.adjustedAmount).toFixed(2),
    })),
  ];
}

export function balanceOf(items: OpenItem[]): Prisma.Decimal {
  return items.reduce((sum, item) => sum.plus(item.outstanding), D(0));
}

/** Adds to (or, negative, takes from) an item's paid or adjusted amount and refreshes its status. */
export async function changeItem(tx: Tx, kind: ItemKind, id: string, change: { paid?: Prisma.Decimal; adjusted?: Prisma.Decimal }) {
  if (kind === "invoice") {
    const d = await tx.delivery.findUniqueOrThrow({ where: { id }, select: { totalAmount: true, paidAmount: true, adjustedAmount: true, status: true, fulfilmentStatus: true } });
    if (d.status !== "POSTED") throw new FinanceRuleError("This invoice has been voided.");
    if (d.fulfilmentStatus !== "DELIVERED") throw new FinanceRuleError("This order hasn't been delivered yet, so nothing can be paid on it.");
    const paid = d.paidAmount.plus(change.paid ?? 0);
    const adjusted = d.adjustedAmount.plus(change.adjusted ?? 0);
    await tx.delivery.update({ where: { id }, data: { paidAmount: paid, adjustedAmount: adjusted, paymentStatus: paymentStatusFor(d.totalAmount, paid, adjusted) } });
  } else {
    const a = await tx.shopBalanceAdjustment.findUniqueOrThrow({ where: { id }, select: { amount: true, paidAmount: true, adjustedAmount: true } });
    const paid = a.paidAmount.plus(change.paid ?? 0);
    const adjusted = a.adjustedAmount.plus(change.adjusted ?? 0);
    await tx.shopBalanceAdjustment.update({ where: { id }, data: { paidAmount: paid, adjustedAmount: adjusted, paymentStatus: paymentStatusFor(a.amount, paid, adjusted) } });
  }
}

export const itemKey = (kind: ItemKind, id: string) => `${kind}:${id}`;
export function parseItemKey(key: string): { kind: ItemKind; id: string } {
  const [kind, id] = key.split(":");
  return { kind: kind as ItemKind, id };
}

// --------------------------------------------------- supplier open items ---

/** Purchases of a supplier that can be paid (ordered or received, not draft or cancelled). */
export async function supplierItems(tx: Tx, supplierId: string) {
  const purchases = await tx.purchase.findMany({
    where: { supplierId, status: { in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] } },
    select: { id: true, purchaseNumber: true, purchaseDate: true, createdAt: true, totalAmount: true, paidAmount: true, adjustedAmount: true },
  });
  return purchases.map((p) => ({
    id: p.id,
    number: p.purchaseNumber,
    day: fromDbDate(p.purchaseDate),
    createdAt: p.createdAt.toISOString(),
    amount: p.totalAmount.toFixed(2),
    outstanding: p.totalAmount.minus(p.paidAmount).minus(p.adjustedAmount).toFixed(2),
  }));
}

export async function changePurchasePaid(tx: Tx, purchaseId: string, delta: Prisma.Decimal) {
  const p = await tx.purchase.findUniqueOrThrow({ where: { id: purchaseId }, select: { totalAmount: true, paidAmount: true, adjustedAmount: true } });
  const paid = p.paidAmount.plus(delta);
  await tx.purchase.update({ where: { id: purchaseId }, data: { paidAmount: paid, paymentStatus: paymentStatusFor(p.totalAmount, paid, p.adjustedAmount) } });
}

// -------------------------------------------------------------- cashbook ---

export async function cashEntry(
  tx: Tx,
  input: {
    day: string;
    direction: CashDirection;
    type: CashbookEntryType;
    amount: string | Prisma.Decimal;
    method: PaymentMethod;
    description: string;
    userId: string;
    customerPaymentId?: string;
    supplierPaymentId?: string;
    expenseId?: string;
    reversalOfId?: string;
    requestId?: string;
  },
) {
  return tx.cashbookEntry.create({
    data: {
      entryDate: toDbDate(input.day),
      direction: input.direction,
      entryType: input.type,
      amount: input.amount,
      method: input.method,
      description: input.description.slice(0, 500),
      customerPaymentId: input.customerPaymentId,
      supplierPaymentId: input.supplierPaymentId,
      expenseId: input.expenseId,
      reversalOfId: input.reversalOfId,
      requestId: input.requestId,
      createdById: input.userId,
    },
    select: { id: true },
  });
}

/** Reverses a cashbook entry once, with the opposite direction. */
export async function reverseCashEntry(tx: Tx, entryId: string, input: { day: string; description: string; userId: string }) {
  const entry = await tx.cashbookEntry.findUniqueOrThrow({ where: { id: entryId }, select: { id: true, direction: true, amount: true, method: true, reversedBy: { select: { id: true } } } });
  if (entry.reversedBy) throw new FinanceRuleError("This cashbook entry has already been reversed.");
  return cashEntry(tx, {
    day: input.day,
    direction: entry.direction === "IN" ? "OUT" : "IN",
    type: "REVERSAL",
    amount: entry.amount,
    method: entry.method,
    description: input.description,
    reversalOfId: entry.id,
    userId: input.userId,
  });
}
