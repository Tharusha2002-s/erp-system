import "server-only";

import { verifySession } from "@/lib/auth/dal";
import type { BusinessBalanceDirection } from "@/lib/generated/prisma/enums";
import { PAGE_SIZE } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { fromDbDate } from "@/lib/time";
import { type BusinessBalanceSummary, type HistoryRow, signedAmount, summarize, withRunningBalance } from "./rules";
import { toPlainString } from "@/lib/fixed-decimal";

/**
 * Business balance queries (T129). Every export verifies the session. Read
 * only: the figures are computed from the entries and the posted supplier
 * payments, expenses, invoices and shop payments, never stored.
 */

const ZERO = "0.00";
const text = (value: { toFixed(digits: number): string } | null | undefined) => (value ? value.toFixed(2) : ZERO);

export type BusinessBalanceOverview = BusinessBalanceSummary & {
  /** The opening entry in force, if any. */
  openingEntry: { id: string; number: string; day: string } | null;
  /** The cashbook's opening cash balance (not reversed): suggested for the opening business balance. */
  openingCash: string;
  /** Posted shop payments, all time (money actually received from shops). */
  moneyReceived: string;
  moneyReceivedCount: number;
  supplierPaymentCount: number;
  expenseCount: number;
  invoiceCount: number;
};

export async function getBusinessBalance(): Promise<BusinessBalanceOverview> {
  await verifySession();
  const [groups, opening, suppliers, expenses, sales, received, cashOpening] = await Promise.all([
    prisma.businessBalanceEntry.groupBy({ by: ["source", "direction"], _sum: { amount: true } }),
    prisma.businessBalanceEntry.findFirst({
      where: { source: "OPENING", reversalOfId: null, reversedBy: { is: null } },
      orderBy: { createdAt: "desc" },
      select: { id: true, entryNumber: true, entryDate: true },
    }),
    prisma.supplierPayment.aggregate({ where: { status: "POSTED" }, _sum: { amount: true }, _count: true }),
    prisma.expense.aggregate({ where: { status: "POSTED" }, _sum: { amount: true }, _count: true }),
    prisma.delivery.aggregate({ where: { status: "POSTED", fulfilmentStatus: "DELIVERED" }, _sum: { totalAmount: true }, _count: true }),
    prisma.customerPayment.aggregate({ where: { status: "POSTED" }, _sum: { amount: true }, _count: true }),
    prisma.cashbookEntry.aggregate({ where: { entryType: "OPENING_BALANCE", direction: "IN", reversedBy: { is: null } }, _sum: { amount: true } }),
  ]);
  const summary = summarize(
    groups.map((g) => ({ source: g.source, direction: g.direction, amount: text(g._sum.amount) })),
    { supplierPayments: text(suppliers._sum.amount), expenses: text(expenses._sum.amount) },
    text(sales._sum.totalAmount),
  );
  return {
    ...summary,
    openingEntry: opening ? { id: opening.id, number: opening.entryNumber, day: fromDbDate(opening.entryDate) } : null,
    openingCash: text(cashOpening._sum.amount),
    moneyReceived: text(received._sum.amount),
    moneyReceivedCount: received._count,
    supplierPaymentCount: suppliers._count,
    expenseCount: expenses._count,
    invoiceCount: sales._count,
  };
}

export type BusinessBalanceHistory = {
  rows: (HistoryRow & { balance: string })[];
  total: number;
  page: number;
  pages: number;
};

/**
 * Everything that changed the business balance, newest first, with the
 * balance after each row: the manual entries (and their reversals) and the
 * money paid out (posted supplier payments and expenses). Voided payments and
 * expenses are not money paid, so they are not listed.
 */
export async function getBusinessBalanceHistory(page = 1): Promise<BusinessBalanceHistory> {
  await verifySession();
  const [entries, suppliers, expenses] = await Promise.all([
    prisma.businessBalanceEntry.findMany({
      select: {
        id: true,
        entryNumber: true,
        entryDate: true,
        direction: true,
        source: true,
        amount: true,
        description: true,
        reference: true,
        createdAt: true,
        createdBy: { select: { name: true } },
        reversalOf: { select: { entryNumber: true } },
        reversedBy: { select: { entryNumber: true } },
      },
    }),
    prisma.supplierPayment.findMany({
      where: { status: "POSTED" },
      select: { id: true, paymentNumber: true, paymentDate: true, amount: true, createdAt: true, supplier: { select: { name: true } } },
    }),
    prisma.expense.findMany({
      where: { status: "POSTED" },
      select: { id: true, expenseNumber: true, expenseDate: true, amount: true, description: true, createdAt: true, category: { select: { name: true } } },
    }),
  ]);
  const negate = (amount: { toFixed(d: number): string }) => `-${amount.toFixed(2)}`;
  const manual: HistoryRow[] = entries.map((e) => ({
    key: `entry:${e.id}`,
    kind: e.source,
    day: fromDbDate(e.entryDate),
    at: e.createdAt.toISOString(),
    number: e.entryNumber,
    description: [e.reversalOf ? `Reversal of ${e.reversalOf.entryNumber}: ${e.description}` : e.description, e.reference && `Ref ${e.reference}`].filter(Boolean).join(" · "),
    change: toPlainString(signedAmount(e.direction as BusinessBalanceDirection, e.amount.toFixed(2))),
    href: null,
    entryId: e.id,
    reversal: Boolean(e.reversalOf),
    reversed: Boolean(e.reversedBy),
    createdBy: e.createdBy.name,
  }));
  const paidOut: HistoryRow[] = [
    ...suppliers.map((p) => ({
      key: `supplier-payment:${p.id}`,
      kind: "SUPPLIER_PAYMENT" as const,
      day: fromDbDate(p.paymentDate),
      at: p.createdAt.toISOString(),
      number: p.paymentNumber,
      description: `Paid to ${p.supplier.name}`,
      change: negate(p.amount),
      href: `/payments/supplier-payments/${p.id}`,
    })),
    ...expenses.map((x) => ({
      key: `expense:${x.id}`,
      kind: "EXPENSE" as const,
      day: fromDbDate(x.expenseDate),
      at: x.createdAt.toISOString(),
      number: x.expenseNumber,
      description: `${x.category.name}: ${x.description}`,
      change: negate(x.amount),
      href: `/expenses/${x.id}`,
    })),
  ];
  const all = withRunningBalance([...manual, ...paidOut]);
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const current = Math.min(Math.max(1, page), pages);
  return { rows: all.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE), total: all.length, page: current, pages };
}
