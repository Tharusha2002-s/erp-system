import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import { sqlTable } from "@/lib/db/sql";
import { Prisma } from "@/lib/generated/prisma/client";
import type { ShopAdjustmentType } from "@/lib/generated/prisma/enums";
import { type RawSearchParams, first } from "@/lib/list-params";
import { prisma } from "@/lib/prisma";
import { fromDbDate, toDbDate } from "@/lib/time";
import {
  type AdjustmentListParams,
  type PaymentListParams,
  dayParam,
  getShopStatement,
  idParam,
  listCashbook,
  listExpenses,
  listShopAdjustments,
  listShopPayments,
  listSupplierPayments,
  methodParam,
  shopBalances,
  supplierBalances,
} from "./queries";
import { ADJUSTMENT_TYPE_LABEL, DIRECTION_LABEL, PAYMENT_METHOD_LABEL, adjustmentClass, profitAndLoss } from "./rules";

/**
 * Financial overview and reports (SRS 8.1, 8.2; Stage 9 brief sections 3,
 * 11, 12). Profit comes from delivered lines' batch cost snapshots; cash
 * comes from the cashbook; receivables and payables from open items. The
 * three are never mixed: a collection is not a sale, a supplier payment is not
 * a purchase or an expense, and an adjustment is never cash.
 */

const dec = (v: unknown) => new Prisma.Decimal(v === null || v === undefined ? 0 : String(v));
const ZERO = new Prisma.Decimal(0);

type Range = { from: string; to: string };

/** Net adjustments in a period by profit class; a reversal counts against its original's class. */
async function adjustmentTotals(range: Range) {
  const rows = await prisma.shopBalanceAdjustment.findMany({
    where: { adjustmentDate: { gte: toDbDate(range.from), lte: toDbDate(range.to) } },
    select: { type: true, direction: true, amount: true, reversalOf: { select: { type: true, direction: true } } },
  });
  const t = { discounts: ZERO, badDebts: ZERO, correctionsUp: ZERO, correctionsDown: ZERO, reductions: ZERO, increases: ZERO };
  for (const r of rows) {
    const originalDirection = r.reversalOf?.direction ?? r.direction;
    const sign = r.type === "REVERSAL" ? -1 : 1;
    const amount = r.amount.times(sign);
    if (originalDirection === "REDUCTION") t.reductions = t.reductions.plus(amount);
    else t.increases = t.increases.plus(amount);
    const cls = adjustmentClass(r.type, r.reversalOf?.type);
    if (cls === "DISCOUNT") t.discounts = t.discounts.plus(amount);
    else if (cls === "BAD_DEBT") t.badDebts = t.badDebts.plus(amount);
    else if (cls === "OPENING") continue; // debt from before the ERP (T124): never profit, nor a correction
    else if (originalDirection === "INCREASE") t.correctionsUp = t.correctionsUp.plus(amount);
    else t.correctionsDown = t.correctionsDown.plus(amount);
  }
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.toFixed(2)])) as Record<keyof typeof t, string>;
}

async function salesTotals(range: Range) {
  const s = await prisma.delivery.aggregate({
    // Sales: delivered orders only, on their delivery date (T135).
    where: { status: "POSTED", fulfilmentStatus: "DELIVERED", deliveryDate: { gte: toDbDate(range.from), lte: toDbDate(range.to) } },
    _sum: { totalAmount: true, cogsAmount: true },
    _count: true,
  });
  return { sales: (s._sum.totalAmount ?? ZERO).toFixed(2), cogs: (s._sum.cogsAmount ?? ZERO).toFixed(2), invoices: s._count };
}

/**
 * Sales, profit and expenses for a period, by transaction date, with the same
 * calculation as the Profit and loss report and getFinanceOverview: revenue
 * and cost of goods from valid invoices (their current lines; voided ones
 * never count; what was collected doesn't matter), discounts and bad-debt
 * write-offs from shop balance adjustments, expenses from posted expenses.
 * Lighter than getFinanceOverview (no balances): the dashboard's daily cards.
 */
export async function getProfitSummary(range: Range) {
  await verifySession();
  const [sales, adjustments, expenses] = await Promise.all([
    salesTotals(range),
    adjustmentTotals(range),
    prisma.expense.aggregate({ where: { status: "POSTED", expenseDate: { gte: toDbDate(range.from), lte: toDbDate(range.to) } }, _sum: { amount: true }, _count: true }),
  ]);
  const expenseTotal = (expenses._sum.amount ?? ZERO).toFixed(2);
  const pnl = profitAndLoss({ sales: sales.sales, cogs: sales.cogs, discounts: adjustments.discounts, badDebts: adjustments.badDebts, expenses: expenseTotal });
  return {
    range,
    sales: sales.sales,
    invoices: sales.invoices,
    cogs: sales.cogs,
    discounts: adjustments.discounts,
    badDebts: adjustments.badDebts,
    expenses: expenseTotal,
    expenseCount: expenses._count,
    grossProfit: pnl.grossProfit,
    netProfit: pnl.netProfit,
  };
}

export async function getFinanceOverview(range: Range) {
  await verifySession();
  const inRange = { gte: toDbDate(range.from), lte: toDbDate(range.to) };
  const [shops, suppliers, invoiceStatus, collections, adjustments, supplierPaid, purchaseStatus, expenses, expensesAll, byCategory, categories, sales, purchases, cash] =
    await Promise.all([
      shopBalances(),
      supplierBalances(),
      prisma.delivery.groupBy({ by: ["paymentStatus"], where: { status: "POSTED", fulfilmentStatus: "DELIVERED" }, _count: true, _sum: { totalAmount: true, paidAmount: true, adjustedAmount: true } }),
      prisma.customerPayment.aggregate({ where: { status: "POSTED", paymentDate: inRange }, _sum: { amount: true }, _count: true }),
      adjustmentTotals(range),
      prisma.supplierPayment.aggregate({ where: { status: "POSTED", paymentDate: inRange }, _sum: { amount: true }, _count: true }),
      prisma.purchase.groupBy({
        by: ["paymentStatus"],
        where: { status: { in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] } },
        _count: true,
        _sum: { totalAmount: true, paidAmount: true, adjustedAmount: true },
      }),
      prisma.expense.aggregate({ where: { status: "POSTED", expenseDate: inRange }, _sum: { amount: true }, _count: true }),
      prisma.expense.aggregate({ where: { status: "POSTED" }, _sum: { amount: true } }),
      prisma.expense.groupBy({ by: ["categoryId"], where: { status: "POSTED", expenseDate: inRange }, _sum: { amount: true } }),
      prisma.expenseCategory.findMany({ select: { id: true, name: true } }),
      salesTotals(range),
      prisma.purchase.aggregate({ where: { status: { in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] }, purchaseDate: inRange }, _sum: { totalAmount: true }, _count: true }),
      // Active entries only: a voided payment (or expense) and its reversal are neither money in nor money out,
      // as on the Cashbook report. Net cash is the same either way.
      prisma.cashbookEntry.groupBy({ by: ["direction"], where: { entryDate: inRange, entryType: { not: "REVERSAL" }, reversedBy: { is: null } }, _sum: { amount: true } }),
    ]);
  const receivable = [...shops.values()].reduce((sum, s) => sum.plus(s.outstanding), ZERO);
  const payable = [...suppliers.values()].reduce((sum, s) => sum.plus(s.outstanding), ZERO);
  const status = (rows: typeof invoiceStatus, key: "PAID" | "PARTIALLY_PAID" | "UNPAID") => {
    const r = rows.find((x) => x.paymentStatus === key);
    return { count: r?._count ?? 0, outstanding: r ? dec(r._sum.totalAmount).minus(dec(r._sum.paidAmount)).minus(dec(r._sum.adjustedAmount)).toFixed(2) : "0.00", total: (r?._sum.totalAmount ?? ZERO).toFixed(2) };
  };
  const pstatus = (key: "PAID" | "PARTIALLY_PAID" | "UNPAID") => {
    const r = purchaseStatus.find((x) => x.paymentStatus === key);
    return { count: r?._count ?? 0, outstanding: r ? dec(r._sum.totalAmount).minus(dec(r._sum.paidAmount)).minus(dec(r._sum.adjustedAmount)).toFixed(2) : "0.00" };
  };
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const cashIn = (cash.find((c) => c.direction === "IN")?._sum.amount ?? ZERO).toFixed(2);
  const cashOut = (cash.find((c) => c.direction === "OUT")?._sum.amount ?? ZERO).toFixed(2);
  const expenseTotal = (expenses._sum.amount ?? ZERO).toFixed(2);
  const pnl = profitAndLoss({ sales: sales.sales, cogs: sales.cogs, discounts: adjustments.discounts, badDebts: adjustments.badDebts, expenses: expenseTotal });
  return {
    range,
    receivables: {
      outstanding: receivable.toFixed(2),
      shopsOwing: [...shops.values()].filter((s) => dec(s.outstanding).greaterThan(0)).length,
      collections: (collections._sum.amount ?? ZERO).toFixed(2),
      collectionsCount: collections._count,
      paid: status(invoiceStatus, "PAID"),
      partial: status(invoiceStatus, "PARTIALLY_PAID"),
      unpaid: status(invoiceStatus, "UNPAID"),
      reductions: adjustments.reductions,
      increases: adjustments.increases,
    },
    payables: {
      outstanding: payable.toFixed(2),
      suppliersOwed: [...suppliers.values()].filter((s) => dec(s.outstanding).greaterThan(0)).length,
      payments: (supplierPaid._sum.amount ?? ZERO).toFixed(2),
      paymentsCount: supplierPaid._count,
      unpaid: pstatus("UNPAID"),
      partial: pstatus("PARTIALLY_PAID"),
    },
    expenses: {
      total: expenseTotal,
      count: expenses._count,
      allTime: (expensesAll._sum.amount ?? ZERO).toFixed(2),
      byCategory: byCategory.map((c) => ({ name: names.get(c.categoryId) ?? "", amount: (c._sum.amount ?? ZERO).toFixed(2) })).sort((a, b) => Number(b.amount) - Number(a.amount)),
    },
    summary: {
      sales: sales.sales,
      invoices: sales.invoices,
      cogs: sales.cogs,
      collections: (collections._sum.amount ?? ZERO).toFixed(2),
      purchases: (purchases._sum.totalAmount ?? ZERO).toFixed(2),
      supplierPayments: (supplierPaid._sum.amount ?? ZERO).toFixed(2),
      expenses: expenseTotal,
      discounts: adjustments.discounts,
      badDebts: adjustments.badDebts,
      corrections: dec(adjustments.correctionsUp).minus(adjustments.correctionsDown).toFixed(2),
      ...pnl,
      cashIn,
      cashOut,
      netCash: dec(cashIn).minus(cashOut).toFixed(2),
    },
  };
}

// ============================================================== reports ===

export type FinanceReportKind =
  | "receivables"
  | "shop-payments"
  | "adjustments"
  | "statement"
  | "payables"
  | "supplier-payments"
  | "expenses"
  | "cashbook"
  | "sales-collections"
  | "purchases-payments"
  | "gross-profit"
  | "profit-loss";

export const FINANCE_REPORTS: { kind: FinanceReportKind; label: string }[] = [
  { kind: "profit-loss", label: "Profit and loss" },
  { kind: "gross-profit", label: "Gross profit" },
  { kind: "sales-collections", label: "Sales and collections" },
  { kind: "receivables", label: "Shop outstanding" },
  { kind: "statement", label: "Shop statement" },
  { kind: "shop-payments", label: "Shop payments" },
  { kind: "adjustments", label: "Balance adjustments" },
  { kind: "payables", label: "Supplier outstanding" },
  { kind: "supplier-payments", label: "Supplier payments" },
  { kind: "purchases-payments", label: "Purchases and payments" },
  { kind: "expenses", label: "Expenses" },
  { kind: "cashbook", label: "Cashbook" },
];

export type ReportParams = {
  report: FinanceReportKind;
  from: string;
  to: string;
  shop: string;
  supplier: string;
  method: ReturnType<typeof methodParam>;
  type: ShopAdjustmentType | "";
  category: string;
  group: "product" | "shop";
};

export function parseFinanceReportParams(raw: RawSearchParams, period: { from: string; to: string }): ReportParams {
  const report = first(raw, "report") as FinanceReportKind;
  const type = first(raw, "type") as ShopAdjustmentType;
  return {
    report: FINANCE_REPORTS.some((r) => r.kind === report) ? report : "profit-loss",
    from: period.from,
    to: period.to,
    shop: idParam(raw, "shop"),
    supplier: idParam(raw, "supplier"),
    method: methodParam(raw),
    type: ["DISCOUNT", "BAD_DEBT_WRITE_OFF", "CORRECTION", "OTHER", "REVERSAL"].includes(type) ? type : "",
    category: idParam(raw, "category"),
    group: first(raw, "group") === "shop" ? "shop" : "product",
  };
}

export type Cell = { text: string; kind?: "money" | "signed" | "date" | "month" | "qty" | "price"; href?: string; tone?: "muted" | "negative" | "strong" };
export type Column = { key: string; label: string; align?: "right" };
export type ReportTable = {
  title: string;
  description: string;
  columns: Column[];
  rows: Record<string, Cell>[];
  totals?: Record<string, Cell>;
  summary?: { label: string; value: string; strong?: boolean; indent?: boolean; negative?: boolean }[];
  note?: string;
  empty: string;
  /** More rows matched than the report shows (narrow the filters). */
  truncated?: boolean;
};

const c = (text: string | null | undefined, href?: string, tone?: Cell["tone"]): Cell => ({ text: text ?? "—", href, tone });
const mc = (v: string | Prisma.Decimal, tone?: Cell["tone"]): Cell => ({ text: typeof v === "string" ? v : v.toFixed(2), kind: "money", tone });
const dc = (day: string | null): Cell => (day ? { text: day, kind: "date" } : { text: "—" });

function paymentParams(p: ReportParams): PaymentListParams {
  return { q: "", shop: p.shop, supplier: p.supplier, method: p.method, status: "", from: p.from, to: p.to, page: 1 };
}

/** Builds the selected report from real records. Money cells are tagged and formatted by the page. */
export async function getFinanceReport(p: ReportParams): Promise<ReportTable | { statement: NonNullable<Awaited<ReturnType<typeof getShopStatement>>> } | { needsShop: true }> {
  await verifySession();
  switch (p.report) {
    case "receivables": {
      const shops = [...(await shopBalances()).values()].filter((s) => (p.shop ? s.id === p.shop : dec(s.invoiced).greaterThan(0) || dec(s.increases).greaterThan(0)));
      shops.sort((a, b) => Number(b.outstanding) - Number(a.outstanding) || a.name.localeCompare(b.name));
      const sum = (k: "invoiced" | "paid" | "increases" | "reductions" | "outstanding") => shops.reduce((t, s) => t.plus(s[k]), ZERO);
      return {
        title: "Shop outstanding",
        description: "Current balance of every shop: invoices − payments + balance increases (opening balances included) − balance reductions (voided invoices and payments excluded).",
        columns: [
          { key: "shop", label: "Shop" },
          { key: "invoiced", label: "Invoiced", align: "right" },
          { key: "paid", label: "Paid", align: "right" },
          { key: "increases", label: "Increases", align: "right" },
          { key: "reductions", label: "Reductions", align: "right" },
          { key: "outstanding", label: "Outstanding", align: "right" },
          { key: "open", label: "Open items", align: "right" },
          { key: "last", label: "Last payment" },
        ],
        rows: shops.map((s) => ({
          shop: c(s.name, `/payments/shops/${s.id}`),
          invoiced: mc(s.invoiced),
          paid: mc(s.paid),
          increases: mc(s.increases),
          reductions: mc(s.reductions),
          outstanding: mc(s.outstanding, "strong"),
          open: c(String(s.openItems)),
          last: dc(s.lastPayment),
        })),
        totals: { shop: c("Total"), invoiced: mc(sum("invoiced")), paid: mc(sum("paid")), increases: mc(sum("increases")), reductions: mc(sum("reductions")), outstanding: mc(sum("outstanding"), "strong") },
        empty: "No shop has invoices yet.",
      };
    }
    case "statement": {
      if (!p.shop) return { needsShop: true };
      const statement = await getShopStatement(p.shop, p.from, p.to);
      return statement ? { statement } : { needsShop: true };
    }
    case "shop-payments": {
      const { rows, sum } = await listShopPayments(paymentParams(p), null);
      return {
        title: "Shop payments",
        description: "Payments received from shops in the period (cash collected, not sales). Voided payments are listed but not counted.",
        columns: [
          { key: "date", label: "Date" },
          { key: "number", label: "Receipt" },
          { key: "shop", label: "Shop" },
          { key: "items", label: "Invoices" },
          { key: "method", label: "Method" },
          { key: "reference", label: "Reference" },
          { key: "amount", label: "Amount", align: "right" },
        ],
        rows: rows.map((r) => ({
          date: dc(r.date),
          number: c(r.status === "VOIDED" ? `${r.number} (voided)` : r.number, `/payments/received/${r.id}`, r.status === "VOIDED" ? "muted" : undefined),
          shop: c(r.shop.name),
          items: c(r.items.join(", ")),
          method: c(PAYMENT_METHOD_LABEL[r.method]),
          reference: c(r.reference),
          amount: mc(r.amount, r.status === "VOIDED" ? "muted" : undefined),
        })),
        totals: { date: c("Total received"), amount: mc(sum, "strong") },
        empty: "No shop payments in this period.",
      };
    }
    case "adjustments": {
      const params: AdjustmentListParams = { q: "", shop: p.shop, type: p.type, direction: "", from: p.from, to: p.to, page: 1 };
      const { rows } = await listShopAdjustments(params, null);
      const totals = await adjustmentTotals(p);
      return {
        title: "Shop balance adjustments",
        description: "Manual increases and reductions of shop balances. These are not cash: they never appear in the cashbook.",
        columns: [
          { key: "date", label: "Date" },
          { key: "number", label: "Reference" },
          { key: "shop", label: "Shop" },
          { key: "type", label: "Type" },
          { key: "change", label: "Change", align: "right" },
          { key: "before", label: "Before", align: "right" },
          { key: "after", label: "After", align: "right" },
          { key: "reason", label: "Reason" },
        ],
        rows: rows.map((r) => ({
          date: dc(r.date),
          number: c(r.number, `/payments/adjustments/${r.id}`),
          shop: c(r.shop.name),
          type: c(`${ADJUSTMENT_TYPE_LABEL[r.type]}${r.reversalOf ? ` of ${r.reversalOf.number}` : ""}${r.reversedBy ? " (reversed)" : ""}`),
          change: { text: `${r.direction === "INCREASE" ? "" : "-"}${r.amount}`, kind: "signed" },
          before: mc(r.before),
          after: mc(r.after),
          reason: c(r.reason),
        })),
        summary: [
          { label: "Net reductions (after reversals)", value: totals.reductions },
          { label: "  of which discounts", value: totals.discounts, indent: true },
          { label: "  of which bad debts written off", value: totals.badDebts, indent: true },
          { label: "  of which corrections and other", value: totals.correctionsDown, indent: true },
          { label: "Net increases (after reversals)", value: totals.increases },
        ],
        empty: "No balance adjustments in this period.",
      };
    }
    case "payables": {
      const suppliers = [...(await supplierBalances()).values()].filter((s) => (p.supplier ? s.id === p.supplier : dec(s.purchased).greaterThan(0) || dec(s.opening).greaterThan(0)));
      suppliers.sort((a, b) => Number(b.outstanding) - Number(a.outstanding) || a.name.localeCompare(b.name));
      const sum = (k: "opening" | "purchased" | "paid" | "adjusted" | "outstanding") => suppliers.reduce((t, s) => t.plus(s[k]), ZERO);
      return {
        title: "Supplier outstanding",
        description:
          "What is owed to each supplier: opening balance (owed before the ERP) + ordered or received purchases − payments − supplier credits (damaged, rejected or short goods).",
        columns: [
          { key: "supplier", label: "Supplier" },
          { key: "opening", label: "Opening balance", align: "right" },
          { key: "purchased", label: "Purchases", align: "right" },
          { key: "paid", label: "Paid", align: "right" },
          { key: "adjusted", label: "Credits", align: "right" },
          { key: "outstanding", label: "Outstanding", align: "right" },
          { key: "open", label: "Open purchases", align: "right" },
          { key: "last", label: "Last payment" },
        ],
        rows: suppliers.map((s) => ({
          supplier: c(s.name, `/payments/suppliers/${s.id}`),
          opening: mc(s.opening),
          purchased: mc(s.purchased),
          paid: mc(s.paid),
          adjusted: mc(s.adjusted),
          outstanding: mc(s.outstanding, "strong"),
          open: c(String(s.openPurchases)),
          last: dc(s.lastPayment),
        })),
        totals: { supplier: c("Total"), opening: mc(sum("opening")), purchased: mc(sum("purchased")), paid: mc(sum("paid")), adjusted: mc(sum("adjusted")), outstanding: mc(sum("outstanding"), "strong") },
        empty: "No supplier has purchases or an opening balance yet.",
      };
    }
    case "supplier-payments": {
      const { rows, sum } = await listSupplierPayments(paymentParams(p), null);
      return {
        title: "Supplier payments",
        description: "Payments made to suppliers in the period. They settle purchases; they are not purchases or expenses.",
        columns: [
          { key: "date", label: "Date" },
          { key: "number", label: "Voucher" },
          { key: "supplier", label: "Supplier" },
          { key: "items", label: "Purchases" },
          { key: "method", label: "Method" },
          { key: "reference", label: "Reference" },
          { key: "amount", label: "Amount", align: "right" },
        ],
        rows: rows.map((r) => ({
          date: dc(r.date),
          number: c(r.status === "VOIDED" ? `${r.number} (voided)` : r.number, `/payments/supplier-payments/${r.id}`, r.status === "VOIDED" ? "muted" : undefined),
          supplier: c(r.supplier.name),
          items: c(r.items.join(", ")),
          method: c(PAYMENT_METHOD_LABEL[r.method]),
          reference: c(r.reference),
          amount: mc(r.amount, r.status === "VOIDED" ? "muted" : undefined),
        })),
        totals: { date: c("Total paid"), amount: mc(sum, "strong") },
        empty: "No supplier payments in this period.",
      };
    }
    case "expenses": {
      const { rows, sum, byCategory } = await listExpenses({ q: "", category: p.category, method: p.method, status: "", from: p.from, to: p.to, page: 1 }, null);
      return {
        title: "Expenses",
        description: "Operating expenses in the period. Voided expenses are listed but not counted.",
        columns: [
          { key: "date", label: "Date" },
          { key: "number", label: "Reference" },
          { key: "category", label: "Category" },
          { key: "description", label: "Description" },
          { key: "payee", label: "Payee" },
          { key: "method", label: "Method" },
          { key: "amount", label: "Amount", align: "right" },
        ],
        rows: rows.map((r) => ({
          date: dc(r.date),
          number: c(r.status === "VOIDED" ? `${r.number} (voided)` : r.number, `/expenses/${r.id}`, r.status === "VOIDED" ? "muted" : undefined),
          category: c(r.category.name),
          description: c(r.description),
          payee: c(r.payee),
          method: c(PAYMENT_METHOD_LABEL[r.method]),
          amount: mc(r.amount, r.status === "VOIDED" ? "muted" : undefined),
        })),
        totals: { date: c("Total"), amount: mc(sum, "strong") },
        summary: byCategory.map((b) => ({ label: b.name, value: b.amount })),
        empty: "No expenses in this period.",
      };
    }
    case "cashbook": {
      const book = await listCashbook({ q: "", direction: "", type: "", method: p.method, from: p.from, to: p.to, page: 1 }, null);
      return {
        title: "Cashbook",
        description: book.hasOpening
          ? "Money in and out in the period, with the running balance from the opening balance."
          : "Money in and out in the period. No opening balance is recorded, so the balance starts from zero at the first entry.",
        columns: [
          { key: "date", label: "Date" },
          { key: "reference", label: "Reference" },
          { key: "description", label: "Description" },
          { key: "method", label: "Method" },
          { key: "in", label: "Money in", align: "right" },
          { key: "out", label: "Money out", align: "right" },
          { key: "balance", label: "Balance", align: "right" },
        ],
        rows: book.rows.map((r) => ({
          date: dc(r.date),
          reference: c(r.reference?.label ?? null, r.reference?.href),
          description: c(r.description),
          method: c(PAYMENT_METHOD_LABEL[r.method]),
          in: r.direction === "IN" ? mc(r.amount) : c(""),
          out: r.direction === "OUT" ? mc(r.amount) : c(""),
          balance: mc(r.balance),
        })),
        totals: { date: c("Totals"), in: mc(book.moneyIn, "strong"), out: mc(book.moneyOut, "strong") },
        summary: [
          { label: "Balance at start", value: book.opening },
          { label: "Money in", value: book.moneyIn },
          { label: "Money out", value: book.moneyOut },
          { label: "Balance at end", value: book.closing, strong: true },
        ],
        empty: "No cashbook entries in this period.",
      };
    }
    case "sales-collections":
    case "purchases-payments": {
      const monthly = daysBetween(p.from, p.to) > 62;
      const unit = monthly ? "month" : "day";
      const rows =
        p.report === "sales-collections"
          ? await prisma.$queryRaw<{ period: Date; a: unknown; a_count: number; b: unknown }[]>`
              WITH s AS (SELECT date_trunc(${unit}, delivery_date)::date AS period, SUM(total_amount) AS a, COUNT(*)::int AS a_count
                         FROM ${sqlTable("deliveries")} WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date BETWEEN ${p.from}::date AND ${p.to}::date GROUP BY 1),
                   c AS (SELECT date_trunc(${unit}, payment_date)::date AS period, SUM(amount) AS b
                         FROM ${sqlTable("customer_payments")} WHERE status = 'POSTED' AND payment_date BETWEEN ${p.from}::date AND ${p.to}::date GROUP BY 1)
              SELECT COALESCE(s.period, c.period) AS period, COALESCE(s.a, 0) AS a, COALESCE(s.a_count, 0) AS a_count, COALESCE(c.b, 0) AS b
              FROM s FULL JOIN c ON c.period = s.period ORDER BY 1`
          : await prisma.$queryRaw<{ period: Date; a: unknown; a_count: number; b: unknown }[]>`
              WITH s AS (SELECT date_trunc(${unit}, purchase_date)::date AS period, SUM(total_amount) AS a, COUNT(*)::int AS a_count
                         FROM ${sqlTable("purchases")} WHERE status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED') AND purchase_date BETWEEN ${p.from}::date AND ${p.to}::date GROUP BY 1),
                   c AS (SELECT date_trunc(${unit}, payment_date)::date AS period, SUM(amount) AS b
                         FROM ${sqlTable("supplier_payments")} WHERE status = 'POSTED' AND payment_date BETWEEN ${p.from}::date AND ${p.to}::date GROUP BY 1)
              SELECT COALESCE(s.period, c.period) AS period, COALESCE(s.a, 0) AS a, COALESCE(s.a_count, 0) AS a_count, COALESCE(c.b, 0) AS b
              FROM s FULL JOIN c ON c.period = s.period ORDER BY 1`;
      const sales = p.report === "sales-collections";
      const sumA = rows.reduce((t, r) => t.plus(dec(r.a)), ZERO);
      const sumB = rows.reduce((t, r) => t.plus(dec(r.b)), ZERO);
      return {
        title: sales ? "Sales and collections" : "Purchases and supplier payments",
        description: sales
          ? `Invoiced sales and cash collected, per ${unit}. A collection is money received for earlier or current invoices; it is never a second sale.`
          : `Purchases recorded and payments made to suppliers, per ${unit}. A payment settles a purchase; it is never a second purchase.`,
        columns: [
          { key: "period", label: monthly ? "Month" : "Date" },
          { key: "count", label: sales ? "Invoices" : "Purchases", align: "right" },
          { key: "a", label: sales ? "Sales" : "Purchase value", align: "right" },
          { key: "b", label: sales ? "Collections" : "Supplier payments", align: "right" },
        ],
        rows: rows.map((r) => ({
          period: monthly ? { text: fromDbDate(r.period).slice(0, 7), kind: "month" } : dc(fromDbDate(r.period)),
          count: c(String(r.a_count)),
          a: mc(dec(r.a)),
          b: mc(dec(r.b)),
        })),
        totals: { period: c("Total"), count: c(String(rows.reduce((n, r) => n + r.a_count, 0))), a: mc(sumA, "strong"), b: mc(sumB, "strong") },
        empty: "Nothing recorded in this period.",
      };
    }
    case "gross-profit": {
      const byShop = p.group === "shop";
      const rows = byShop
        ? await prisma.$queryRaw<{ id: string; name: string; sku: string | null; qty: unknown; sales: unknown; cost: unknown; lines: number }[]>`
            SELECT d.shop_id AS id, MIN(d.shop_name_snapshot) AS name, NULL AS sku, SUM(l.quantity) AS qty, SUM(l.line_total) AS sales, SUM(l.line_cost) AS cost, COUNT(DISTINCT d.id)::int AS lines
            FROM ${sqlTable("delivery_lines")} l JOIN ${sqlTable("deliveries")} d ON d.id = l.delivery_id AND l.replaced_at IS NULL
            WHERE d.status = 'POSTED' AND d.fulfilment_status = 'DELIVERED' AND d.delivery_date BETWEEN ${p.from}::date AND ${p.to}::date ${p.shop ? Prisma.sql`AND d.shop_id = ${p.shop}::uuid` : Prisma.empty}
            GROUP BY d.shop_id ORDER BY SUM(l.line_total) - SUM(l.line_cost) DESC`
        : await prisma.$queryRaw<{ id: string; name: string; sku: string | null; qty: unknown; sales: unknown; cost: unknown; lines: number }[]>`
            SELECT l.product_id AS id, MIN(l.product_name_en_snapshot) AS name, MIN(l.sku_snapshot) AS sku, SUM(l.quantity) AS qty, SUM(l.line_total) AS sales, SUM(l.line_cost) AS cost, COUNT(*)::int AS lines
            FROM ${sqlTable("delivery_lines")} l JOIN ${sqlTable("deliveries")} d ON d.id = l.delivery_id AND l.replaced_at IS NULL
            WHERE d.status = 'POSTED' AND d.fulfilment_status = 'DELIVERED' AND d.delivery_date BETWEEN ${p.from}::date AND ${p.to}::date ${p.shop ? Prisma.sql`AND d.shop_id = ${p.shop}::uuid` : Prisma.empty}
            GROUP BY l.product_id ORDER BY SUM(l.line_total) - SUM(l.line_cost) DESC`;
      const sales = rows.reduce((t, r) => t.plus(dec(r.sales)), ZERO);
      const cost = rows.reduce((t, r) => t.plus(dec(r.cost)), ZERO);
      const pct = (profit: Prisma.Decimal, total: Prisma.Decimal) => (total.isZero() ? "—" : `${profit.div(total).times(100).toFixed(1)}%`);
      return {
        title: `Gross profit by ${byShop ? "shop" : "product"}`,
        description: "Sales − cost of goods sold, from each delivered batch line's own buying-price snapshot (never an average). Voided deliveries excluded.",
        columns: [
          { key: "name", label: byShop ? "Shop" : "Product" },
          ...(byShop ? [{ key: "lines", label: "Invoices", align: "right" as const }] : [{ key: "qty", label: "Quantity", align: "right" as const }]),
          { key: "sales", label: "Sales", align: "right" },
          { key: "cost", label: "Cost of goods", align: "right" },
          { key: "profit", label: "Gross profit", align: "right" },
          { key: "margin", label: "Margin", align: "right" },
        ],
        rows: rows.map((r) => {
          const profit = dec(r.sales).minus(dec(r.cost));
          return {
            name: c(r.sku ? `${r.name} (${r.sku})` : r.name, byShop ? `/payments/shops/${r.id}` : `/products/${r.id}`),
            lines: c(String(r.lines)),
            qty: { text: dec(r.qty).toString(), kind: "qty" },
            sales: mc(dec(r.sales)),
            cost: mc(dec(r.cost)),
            profit: mc(profit, profit.isNegative() ? "negative" : "strong"),
            margin: c(pct(profit, dec(r.sales))),
          };
        }),
        totals: { name: c("Total"), sales: mc(sales, "strong"), cost: mc(cost, "strong"), profit: mc(sales.minus(cost), "strong"), margin: c(pct(sales.minus(cost), sales)) },
        empty: "No deliveries in this period.",
      };
    }
    case "profit-loss": {
      const overview = await getFinanceOverview(p);
      const s = overview.summary;
      return {
        title: "Profit and loss",
        description: "Accrual view for the period: invoiced sales and the batch cost of what was delivered, less discounts, bad debts and operating expenses. Cash movements (collections, supplier payments) are not profit items.",
        columns: [],
        rows: [],
        summary: [
          { label: "Sales (invoiced)", value: s.sales },
          { label: "Less discounts given", value: neg(s.discounts), indent: true },
          { label: "Net sales", value: s.netSales, strong: true },
          { label: "Cost of goods sold (batch buying prices)", value: neg(s.cogs), indent: true },
          { label: "Gross profit (sales − cost of goods)", value: s.grossProfit, strong: true },
          ...overview.expenses.byCategory.map((e) => ({ label: `Expense: ${e.name}`, value: neg(e.amount), indent: true })),
          { label: "Bad debts written off", value: neg(s.badDebts), indent: true },
          { label: "Net profit", value: s.netProfit, strong: true, negative: dec(s.netProfit).isNegative() },
        ],
        note: `Balance corrections in the period (${s.corrections}) fix shop balances and are not counted as profit or loss. Gross profit here is before discounts: ${s.grossProfit} − ${s.discounts} discounts = ${dec(s.grossProfit).minus(s.discounts).toFixed(2)}.`,
        empty: "",
      };
    }
  }
}

const neg = (v: string) => dec(v).negated().toFixed(2);

function daysBetween(from: string, to: string) {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
}

export { DIRECTION_LABEL };
export const reportDefaults = (raw: RawSearchParams) => ({ from: dayParam(raw, "from"), to: dayParam(raw, "to") });
export async function businessName() {
  return (await getBusinessContext()).businessName ?? "Retail Distribution";
}
