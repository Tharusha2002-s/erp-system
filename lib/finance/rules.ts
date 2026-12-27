import { type Fixed, add, compare, parseFixed, parseSignedFixed, subtract, toPlainString, zero } from "@/lib/fixed-decimal";
import type { BalanceDirection, PaymentMethod, PaymentStatus, ShopAdjustmentType } from "@/lib/generated/prisma/enums";

/**
 * Financial rules (SRS 4.8, 4.10, 4.11, 5.2 and the Stage 9 brief). Pure
 * functions shared by forms and the server.
 *
 * Receivables use open items: each POSTED invoice and each balance INCREASE
 * is an item with outstanding = amount - paid - adjusted. Payments and balance
 * REDUCTIONS are applied to items. A shop's outstanding is the sum of its items:
 *   invoices - payments + increases - reductions   (reversals cancel their original)
 */

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  CARD: "Card",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = { UNPAID: "Unpaid", PARTIALLY_PAID: "Partially paid", PAID: "Paid" };

export const ADJUSTMENT_TYPE_LABEL: Record<ShopAdjustmentType, string> = {
  DISCOUNT: "Discount",
  BAD_DEBT_WRITE_OFF: "Bad debt write-off",
  CORRECTION: "Balance correction",
  OTHER: "Other approved adjustment",
  REVERSAL: "Reversal",
  OPENING_BALANCE: "Opening balance",
};

/** Shown wherever an opening balance (T124) is listed: what it is, in plain words. */
export const OPENING_BALANCE_TEXT = "Owed before the ERP was used. Not a sale or purchase: no profit, stock or cash.";

export const DIRECTION_LABEL: Record<BalanceDirection, string> = { INCREASE: "Increase", REDUCTION: "Reduction" };

/**
 * Which types the owner may choose for each direction (reversals are created
 * by "Reverse"; an opening balance is entered with the shop, or on its page).
 */
export const ADJUSTMENT_TYPES: Record<BalanceDirection, Exclude<ShopAdjustmentType, "REVERSAL">[]> = {
  REDUCTION: ["DISCOUNT", "BAD_DEBT_WRITE_OFF", "CORRECTION", "OTHER"],
  INCREASE: ["CORRECTION", "OTHER"],
};

/**
 * How an adjustment counts in profit (decision T65): discounts reduce net
 * sales, write-offs are a bad-debt loss, corrections and other adjustments
 * fix balances and are kept out of profit. A reversal takes its original's class.
 * An opening balance (T124) is debt from before the ERP: never profit, and not
 * a correction either.
 */
export type AdjustmentClass = "DISCOUNT" | "BAD_DEBT" | "CORRECTION" | "OPENING";
export function adjustmentClass(type: ShopAdjustmentType, originalType?: ShopAdjustmentType | null): AdjustmentClass {
  const t = type === "REVERSAL" ? (originalType ?? "OTHER") : type;
  if (t === "DISCOUNT") return "DISCOUNT";
  if (t === "BAD_DEBT_WRITE_OFF") return "BAD_DEBT";
  if (t === "OPENING_BALANCE") return "OPENING";
  return "CORRECTION";
}

export function paymentStatusOf(amount: Fixed, paid: Fixed, adjusted: Fixed): PaymentStatus {
  const settled = add(paid, adjusted);
  if (compare(settled, amount) >= 0) return "PAID";
  return settled.units > 0n ? "PARTIALLY_PAID" : "UNPAID";
}

// ----------------------------------------------------------------- items ---

export type ItemKind = "invoice" | "increase";

/** An open receivable item of a shop (an invoice or a balance increase). */
export type OpenItem = {
  kind: ItemKind;
  id: string;
  number: string;
  day: string; // YYYY-MM-DD
  createdAt: string; // ISO, tie-break
  amount: string; // 2 dp
  outstanding: string; // 2 dp, > 0
  /** A balance increase that is the shop's opening balance (T124). */
  opening?: boolean;
};

type ItemOrder = Pick<OpenItem, "day" | "createdAt" | "number">;
const compareItems = (a: ItemOrder, b: ItemOrder) => a.day.localeCompare(b.day) || a.createdAt.localeCompare(b.createdAt) || a.number.localeCompare(b.number);

/** Oldest first: by date, then creation time, then number. */
export function sortItems<T extends ItemOrder>(items: T[]): T[] {
  return [...items].sort(compareItems);
}

/**
 * An invoice's "previous balance": what the shop still owes on its open items
 * that come before the invoice (same oldest-first order as payments use).
 * The invoice itself and anything after it don't count. 2 dp string.
 */
export function balanceBefore(items: (ItemOrder & Pick<OpenItem, "outstanding">)[], invoice: ItemOrder): string {
  let sum = zero(2);
  for (const item of items) {
    if (compareItems(item, invoice) < 0) sum = add(sum, parseFixed(item.outstanding, 2) ?? zero(2));
  }
  return toPlainString(sum);
}

/**
 * Applies a balance REDUCTION to open items, oldest first, until it is used
 * up. Returns the per-item amounts; null if the reduction exceeds the total.
 */
export function allocateOldestFirst(items: OpenItem[], amount: string): { kind: ItemKind; id: string; number: string; amount: string }[] | null {
  let left = parseFixed(amount, 2)!;
  const result: { kind: ItemKind; id: string; number: string; amount: string }[] = [];
  for (const item of sortItems(items)) {
    if (left.units === 0n) break;
    const open = parseFixed(item.outstanding, 2)!;
    if (open.units <= 0n) continue;
    const take = compare(open, left) <= 0 ? open : left;
    result.push({ kind: item.kind, id: item.id, number: item.number, amount: toPlainString(take) });
    left = subtract(left, take);
  }
  return left.units === 0n ? result : null;
}

export function sumMoney(values: string[]): string {
  return toPlainString(values.reduce((total, v) => add(total, parseSignedFixed(v, 2)!), zero(2)));
}

// ------------------------------------------------------------ statement ---

export type StatementEvent = {
  day: string;
  at: string; // ISO creation time, tie-break
  kind: "INVOICE" | "PAYMENT" | "INCREASE" | "REDUCTION";
  reference: string;
  description: string;
  href: string | null;
  /** + increases what the shop owes, - reduces it */
  change: string;
};

export type StatementLine = StatementEvent & { debit: string | null; credit: string | null; balance: string };

/**
 * Shop account statement: opening balance (everything before `from`), the
 * period's events in date order with a running balance, and the closing
 * balance (= the shop's current outstanding when `to` is today).
 */
export function buildStatement(events: StatementEvent[], from: string, to: string) {
  const ordered = [...events].sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at) || a.reference.localeCompare(b.reference));
  let balance = zero(2);
  let debits = zero(2);
  let credits = zero(2);
  for (const e of ordered) if (e.day < from) balance = add(balance, parseSignedFixed(e.change, 2)!);
  const opening = toPlainString(balance);
  const lines: StatementLine[] = [];
  for (const e of ordered) {
    if (e.day < from || e.day > to) continue;
    const change = parseSignedFixed(e.change, 2)!;
    balance = add(balance, change);
    if (change.units >= 0n) debits = add(debits, change);
    else credits = add(credits, { units: -change.units, scale: 2 });
    lines.push({
      ...e,
      debit: change.units >= 0n ? toPlainString(change) : null,
      credit: change.units < 0n ? toPlainString({ units: -change.units, scale: 2 }) : null,
      balance: toPlainString(balance),
    });
  }
  return { opening, lines, debits: toPlainString(debits), credits: toPlainString(credits), closing: toPlainString(balance) };
}

// ---------------------------------------------------------------- profit ---

/**
 * Profit and loss for a period (decision T65):
 *   gross profit = sales - cost of goods sold (batch snapshots of delivered lines)
 *   net profit   = gross profit - discounts given - bad debts written off - operating expenses
 * Supplier payments and collections are cash movements, never profit items.
 */
export function profitAndLoss(input: { sales: string; cogs: string; discounts: string; badDebts: string; expenses: string }) {
  const m = (v: string) => parseSignedFixed(v, 2)!;
  const gross = subtract(m(input.sales), m(input.cogs));
  const net = subtract(subtract(subtract(gross, m(input.discounts)), m(input.badDebts)), m(input.expenses));
  return { grossProfit: toPlainString(gross), netProfit: toPlainString(net), netSales: toPlainString(subtract(m(input.sales), m(input.discounts))) };
}
