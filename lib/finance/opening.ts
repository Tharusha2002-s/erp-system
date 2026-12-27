import "server-only";

import { writeAuditLog } from "@/lib/audit";
import { nextDocumentNumber } from "@/lib/document-numbers";
import { Prisma } from "@/lib/generated/prisma/client";
import { paymentStatusFor } from "@/lib/purchases/posting";
import { fromDbDate, toDbDate } from "@/lib/time";
import { FinanceRuleError, balanceOf, shopItems } from "./posting";

/**
 * Opening outstanding balances (T124): what a shop already owed, or what was
 * already owed to a supplier, before the ERP. Every function runs inside the
 * caller's transaction, which either created the shop / supplier or holds
 * its row lock (lockShop / lockSupplier), so "at most one opening balance in
 * force" can't be broken by two saves at once.
 *
 * Neither kind is a sale, purchase, expense, stock or cash movement: no
 * cashbook entry, no stock, no profit. Payments settle them like any other
 * receivable / payable item.
 */

type Tx = Prisma.TransactionClient;
type Meta = { ipAddress?: string | null; userAgent?: string | null };
const D = (value: string | number | Prisma.Decimal) => new Prisma.Decimal(value);

export const SHOP_OPENING_REASON = "Opening balance: owed before the ERP was used";

export type OpeningInput = { amount: string; note: string | null; requestId: string; day: string; userId: string; meta: Meta };

// ------------------------------------------------------------------ shops ---

/** The shop's opening balance in force (not reversed), if any. */
export function activeShopOpening(tx: Tx, shopId: string) {
  return tx.shopBalanceAdjustment.findFirst({
    where: { shopId, type: "OPENING_BALANCE", reversedBy: { is: null } },
    select: { id: true, adjustmentNumber: true },
  });
}

/** Records a shop's opening balance: a balance INCREASE of type OPENING_BALANCE (SBA- number). */
export async function postShopOpening(tx: Tx, shop: { id: string; name: string }, input: OpeningInput) {
  const existing = await activeShopOpening(tx, shop.id);
  if (existing) throw new FinanceRuleError(`This shop already has an opening balance (${existing.adjustmentNumber}). To change it, reverse that one first.`);
  const before = balanceOf(await shopItems(tx, shop.id));
  const after = before.plus(input.amount);
  const adjustmentNumber = await nextDocumentNumber(tx, "SHOP_ADJUSTMENT", input.day);
  const created = await tx.shopBalanceAdjustment.create({
    data: {
      adjustmentNumber,
      shopId: shop.id,
      shopNameSnapshot: shop.name,
      adjustmentDate: toDbDate(input.day),
      direction: "INCREASE",
      type: "OPENING_BALANCE",
      amount: input.amount,
      balanceBefore: before,
      balanceAfter: after,
      reason: SHOP_OPENING_REASON,
      notes: input.note,
      requestId: input.requestId || null,
      createdById: input.userId,
    },
    select: { id: true },
  });
  await writeAuditLog(
    {
      actorId: input.userId,
      action: "shop.opening_balance",
      entityType: "shop_balance_adjustment",
      entityId: created.id,
      after: { adjustmentNumber, shop: shop.name, amount: input.amount, before: before.toFixed(2), after: after.toFixed(2), note: input.note },
      ...input.meta,
    },
    tx,
  );
  return { id: created.id, number: adjustmentNumber };
}

// -------------------------------------------------------------- suppliers ---

/** The supplier's opening balance in force (POSTED), if any. */
export function activeSupplierOpening(tx: Tx, supplierId: string) {
  return tx.supplierOpeningBalance.findFirst({ where: { supplierId, status: "POSTED" }, select: { id: true, balanceNumber: true } });
}

/** Records what was owed to a supplier before the ERP (SOB- number). */
export async function postSupplierOpening(tx: Tx, supplier: { id: string; name: string }, input: OpeningInput) {
  const existing = await activeSupplierOpening(tx, supplier.id);
  if (existing) throw new FinanceRuleError(`This supplier already has an opening balance (${existing.balanceNumber}). To change it, void that one first.`);
  const balanceNumber = await nextDocumentNumber(tx, "SUPPLIER_OPENING_BALANCE", input.day);
  const created = await tx.supplierOpeningBalance.create({
    data: {
      balanceNumber,
      supplierId: supplier.id,
      supplierNameSnapshot: supplier.name,
      balanceDate: toDbDate(input.day),
      amount: input.amount,
      notes: input.note,
      requestId: input.requestId || null,
      createdById: input.userId,
    },
    select: { id: true },
  });
  await writeAuditLog(
    {
      actorId: input.userId,
      action: "supplier.opening_balance",
      entityType: "supplier_opening_balance",
      entityId: created.id,
      after: { balanceNumber, supplier: supplier.name, amount: input.amount, note: input.note },
      ...input.meta,
    },
    tx,
  );
  return { id: created.id, number: balanceNumber };
}

/** Adds to (or, negative, takes from) an opening balance's paid amount and refreshes its status. */
export async function changeSupplierOpeningPaid(tx: Tx, id: string, delta: Prisma.Decimal) {
  const o = await tx.supplierOpeningBalance.findUniqueOrThrow({ where: { id }, select: { amount: true, paidAmount: true, status: true } });
  if (o.status !== "POSTED" && delta.greaterThan(0)) throw new FinanceRuleError("This opening balance has been voided.");
  const paid = o.paidAmount.plus(delta);
  await tx.supplierOpeningBalance.update({ where: { id }, data: { paidAmount: paid, paymentStatus: paymentStatusFor(o.amount, paid, D(0)) } });
}

/** The supplier's posted opening balance as a payable item (outstanding 0 included). */
export async function supplierOpeningItems(tx: Tx, supplierId: string) {
  const rows = await tx.supplierOpeningBalance.findMany({
    where: { supplierId, status: "POSTED" },
    select: { id: true, balanceNumber: true, balanceDate: true, createdAt: true, amount: true, paidAmount: true },
  });
  return rows.map((o) => ({
    kind: "opening" as const,
    id: o.id,
    number: o.balanceNumber,
    day: fromDbDate(o.balanceDate),
    createdAt: o.createdAt.toISOString(),
    amount: o.amount.toFixed(2),
    outstanding: o.amount.minus(o.paidAmount).toFixed(2),
  }));
}

/** Supplier payment item keys: a purchase is its id; an opening balance "opening:<id>". */
export const openingKey = (id: string) => `opening:${id}`;
export function parseSupplierItemKey(key: string): { kind: "purchase" | "opening"; id: string } {
  return key.startsWith("opening:") ? { kind: "opening", id: key.slice("opening:".length) } : { kind: "purchase", id: key };
}
