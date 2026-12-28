import { type Fixed, add, compare, parseSignedFixed, subtract, toPlainString, zero } from "@/lib/fixed-decimal";
import type { BusinessBalanceDirection, BusinessBalanceSource } from "@/lib/generated/prisma/enums";

/**
 * Business balance (T129, owner's decisions 28 Dec 2026). Pure rules shared by
 * the server, the page and the unit tests.
 *
 * A balance the owner controls by hand, kept apart from the cashbook:
 *
 *   Business balance = opening business balance (the one in force)
 *                    + cash moved in      (Cash entries: add − deduct)
 *                    + sales revenue moved in (Sales revenue entries: add − deduct)
 *                    − money paid to suppliers in the ERP (posted supplier payments)
 *                    − expenses (posted)
 *
 * Invoices, sales revenue and shop payments never change it on their own.
 * A Sales revenue entry moves the amount the owner types out of the sales
 * revenue not yet moved:
 *
 *   Sales revenue not yet moved = total sales revenue (valid invoices) − sales revenue moved in
 *
 * Entries never write to the cashbook, so no money is counted twice; the
 * owner chose no upper limits on the amounts.
 */

export const SOURCE_LABEL: Record<BusinessBalanceSource, string> = {
  OPENING: "Opening balance",
  CASH: "Cash",
  SALES_REVENUE: "Sales revenue",
};

export const DIRECTION_LABEL: Record<BusinessBalanceDirection, string> = { ADD: "Add", DEDUCT: "Deduct" };

/** The sources the owner chooses on an ordinary entry (the opening is set once, on its own). */
export const ENTRY_SOURCES = ["CASH", "SALES_REVENUE"] as const satisfies readonly BusinessBalanceSource[];
export const ENTRY_DIRECTIONS = ["ADD", "DEDUCT"] as const satisfies readonly BusinessBalanceDirection[];

const money = (value: string): Fixed => parseSignedFixed(value, 2, 13) ?? zero(2);
const plain = (value: Fixed) => toPlainString(add(value, zero(2)));

/** +amount for Add, −amount for Deduct. */
export function signedAmount(direction: BusinessBalanceDirection, amount: string): Fixed {
  const value = money(amount);
  return direction === "ADD" ? value : subtract(zero(2), value);
}

export type BalanceEntryInput = { direction: BusinessBalanceDirection; source: BusinessBalanceSource; amount: string };

export type BusinessBalanceSummary = {
  /** The opening business balance in force (0 when none is set). */
  opening: string;
  cashMoved: string;
  salesMoved: string;
  supplierPayments: string;
  expenses: string;
  current: string;
  totalSales: string;
  salesNotMoved: string;
};

/**
 * The business balance from its manual entries (reversals included, with
 * their own direction) and the money paid out (posted supplier payments and
 * expenses); totals are plain strings with 2 decimals.
 */
export function summarize(entries: BalanceEntryInput[], paidOut: { supplierPayments: string; expenses: string }, totalSales: string): BusinessBalanceSummary {
  let opening = zero(2);
  let cash = zero(2);
  let sales = zero(2);
  for (const entry of entries) {
    const signed = signedAmount(entry.direction, entry.amount);
    if (entry.source === "OPENING") opening = add(opening, signed);
    else if (entry.source === "CASH") cash = add(cash, signed);
    else sales = add(sales, signed);
  }
  const suppliers = money(paidOut.supplierPayments);
  const expenses = money(paidOut.expenses);
  const current = subtract(subtract(add(add(opening, cash), sales), suppliers), expenses);
  return {
    opening: plain(opening),
    cashMoved: plain(cash),
    salesMoved: plain(sales),
    supplierPayments: plain(suppliers),
    expenses: plain(expenses),
    current: plain(current),
    totalSales: plain(money(totalSales)),
    salesNotMoved: plain(subtract(money(totalSales), sales)),
  };
}

// ---------------------------------------------------------------- history ---

export type HistoryKind = "OPENING" | "CASH" | "SALES_REVENUE" | "SUPPLIER_PAYMENT" | "EXPENSE";

export type HistoryRow = {
  key: string;
  kind: HistoryKind;
  day: string; // YYYY-MM-DD
  /** Tie-break inside a day: when it was recorded (ISO). */
  at: string;
  number: string;
  description: string;
  /** Signed change to the business balance (+ adds, − deducts). */
  change: string;
  href: string | null;
  /** Manual entries only. */
  entryId?: string;
  reversal?: boolean;
  reversed?: boolean;
  createdBy?: string;
};

export const HISTORY_KIND_LABEL: Record<HistoryKind, string> = {
  OPENING: "Opening balance",
  CASH: "Cash",
  SALES_REVENUE: "Sales revenue",
  SUPPLIER_PAYMENT: "Supplier payment",
  EXPENSE: "Expense",
};

/** Oldest first, with the balance after each row; returned newest first for display. */
export function withRunningBalance(rows: HistoryRow[]): (HistoryRow & { balance: string })[] {
  const ordered = [...rows].sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
  let balance = zero(2);
  const out = ordered.map((row) => {
    balance = add(balance, money(row.change));
    return { ...row, balance: plain(balance) };
  });
  return out.reverse();
}

/** "Rs. 0.00" or more is fine; a negative balance is shown in red with a hint. */
export function isNegative(value: string): boolean {
  return compare(money(value), zero(2)) < 0;
}
