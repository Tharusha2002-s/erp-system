import "server-only";

import { sqlTable as T } from "@/lib/db/sql";
import { getShopStatement, listCashbook, listExpenses, listShopAdjustments, listShopPayments, listSupplierPayments, shopBalances, supplierBalances } from "@/lib/finance/queries";
import type { ReportTable } from "@/lib/finance/reports";
import { ADJUSTMENT_TYPE_LABEL, PAYMENT_METHOD_LABEL, type StatementEvent, buildStatement } from "@/lib/finance/rules";
import { Prisma } from "@/lib/generated/prisma/client";
import { getBatchStockReport, getProductStockReport, getValuationReport, listMovementsForReport } from "@/lib/inventory/queries";
import { MOVEMENT_LABEL, STOCK_STATUS_LABEL } from "@/lib/inventory/rules";
import { prisma } from "@/lib/prisma";
import { fromDbDate } from "@/lib/time";
import { ROW_CAP, col, day, int, money, pct, price, qty, sum, table, text } from "./cells";
import type { ReportFilters } from "./filters";
import { autoGrain, buckets } from "./period";

/**
 * Account, payment, expense, cashbook and stock reports (Stage 10). Balances
 * come from the Stage 9 functions (computed from records); stock from the
 * Stage 7 functions; nothing is recalculated a second way.
 */

type Raw = Record<string, unknown>;
const q = <R,>(sql: Prisma.Sql) => prisma.$queryRaw<R[]>(sql);
const f2 = (v: unknown) => new Prisma.Decimal(String(v ?? 0)).toFixed(2);
const D = (v: unknown) => new Prisma.Decimal(String(v ?? 0));
const statusOf = (s: ReportFilters["recordStatus"]) => (s === "posted" ? "POSTED" : s === "voided" ? "VOIDED" : "");

// ------------------------------------------------------------- statements ---

type Statement = { name: string; from: string; to: string; opening: string; closing: string; debits: string; credits: string; lines: ReturnType<typeof buildStatement>["lines"] };

export function statementTable(st: Statement, title: string, debitLabel = "Charges", creditLabel = "Credits"): ReportTable {
  return table({
    title,
    description: `${debitLabel}: amounts owed. ${creditLabel}: payments and reductions. Voided documents are not included. Closing balance = the balance at the end of the period.`,
    columns: [col("date", "Date"), col("reference", "Reference"), col("details", "Details"), col("debit", debitLabel, true), col("credit", creditLabel, true), col("balance", "Balance", true)],
    rows: [
      { date: day(st.from), details: text("Opening balance"), balance: money(st.opening, "strong") },
      ...st.lines.map((l) => ({
        date: day(l.day),
        reference: text(l.reference, l.href ?? undefined),
        details: text(l.description),
        debit: l.debit ? money(l.debit) : { text: "" },
        credit: l.credit ? money(l.credit) : { text: "" },
        balance: money(l.balance),
      })),
    ],
    totals: { date: text("Closing balance"), debit: money(st.debits), credit: money(st.credits), balance: money(st.closing, "strong") },
  });
}

export async function shopStatement(f: ReportFilters): Promise<ReportTable | null> {
  if (!f.shop) return null;
  const st = await getShopStatement(f.shop, f.period.from, f.period.to);
  if (!st) return null;
  return statementTable({ ...st, name: st.shop.name }, `Statement: ${st.shop.name}`);
}

/** Supplier statement: opening balance owed before the ERP (+, T124), purchases (+), payments (−), supplier credits from GRNs (−). Closing = what is owed. */
export async function supplierStatement(f: ReportFilters): Promise<ReportTable | null> {
  if (!f.supplier) return null;
  const supplier = await prisma.supplier.findUnique({ where: { id: f.supplier }, select: { name: true } });
  if (!supplier) return null;
  const [purchases, payments, credits, openings] = await Promise.all([
    prisma.purchase.findMany({
      where: { supplierId: f.supplier, status: { in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] } },
      select: { id: true, purchaseNumber: true, purchaseDate: true, createdAt: true, totalAmount: true, supplierInvoiceRef: true },
    }),
    prisma.supplierPayment.findMany({ where: { supplierId: f.supplier, status: "POSTED" }, select: { id: true, paymentNumber: true, paymentDate: true, createdAt: true, amount: true, method: true, reference: true } }),
    prisma.purchaseAdjustment.findMany({
      where: { status: "POSTED", purchase: { supplierId: f.supplier, status: { in: ["ORDERED", "PARTIALLY_RECEIVED", "RECEIVED"] } } },
      select: { id: true, adjustmentDate: true, createdAt: true, type: true, amount: true, reason: true, purchase: { select: { id: true, purchaseNumber: true } } },
    }),
    prisma.supplierOpeningBalance.findMany({ where: { supplierId: f.supplier, status: "POSTED" }, select: { balanceNumber: true, balanceDate: true, createdAt: true, amount: true } }),
  ]);
  const events: StatementEvent[] = [
    ...openings.map((o) => ({
      day: fromDbDate(o.balanceDate),
      at: o.createdAt.toISOString(),
      kind: "INVOICE" as const,
      reference: o.balanceNumber,
      description: "Opening balance owed before the ERP",
      href: `/suppliers/${f.supplier}`,
      change: o.amount.toFixed(2),
    })),
    ...purchases.map((p) => ({
      day: fromDbDate(p.purchaseDate),
      at: p.createdAt.toISOString(),
      kind: "INVOICE" as const,
      reference: p.purchaseNumber,
      description: `Purchase${p.supplierInvoiceRef ? ` (bill ${p.supplierInvoiceRef})` : ""}`,
      href: `/purchases/${p.id}`,
      change: p.totalAmount.toFixed(2),
    })),
    ...payments.map((p) => ({
      day: fromDbDate(p.paymentDate),
      at: p.createdAt.toISOString(),
      kind: "PAYMENT" as const,
      reference: p.paymentNumber,
      description: `Payment · ${PAYMENT_METHOD_LABEL[p.method]}${p.reference ? ` · ${p.reference}` : ""}`,
      href: `/payments/supplier-payments/${p.id}`,
      change: p.amount.negated().toFixed(2),
    })),
    ...credits.map((c) => ({
      day: fromDbDate(c.adjustmentDate),
      at: c.createdAt.toISOString(),
      // "Already paid" before the ERP (T122) settles the purchase like a payment, without cash.
      kind: c.type === "PAID_BEFORE_SYSTEM" ? ("PAYMENT" as const) : ("REDUCTION" as const),
      reference: c.purchase.purchaseNumber,
      description: c.type === "PAID_BEFORE_SYSTEM" ? "Already paid before recording in the ERP (no cash)" : `Supplier credit: ${c.reason}`,
      href: c.type === "PAID_BEFORE_SYSTEM" ? `/purchases/${c.purchase.id}` : null,
      change: c.amount.negated().toFixed(2),
    })),
  ];
  const st = buildStatement(events, f.period.from, f.period.to);
  return statementTable({ ...st, name: supplier.name, from: f.period.from, to: f.period.to }, `Supplier statement: ${supplier.name}`, "Purchases", "Payments & credits");
}

// ------------------------------------------------------------ performance ---

export async function shopPerformance(f: ReportFilters): Promise<ReportTable> {
  type Row = { id: string; name: string; invoices: number; sales: unknown; paid: unknown; increases: unknown; reductions: unknown };
  const [period, balances] = await Promise.all([
    q<Row>(Prisma.sql`
      WITH s AS (SELECT shop_id, COUNT(*)::int AS invoices, SUM(total_amount) AS sales FROM ${T("deliveries")} WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date GROUP BY shop_id),
           p AS (SELECT shop_id, SUM(amount) AS paid FROM ${T("customer_payments")} WHERE status = 'POSTED' AND payment_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date GROUP BY shop_id),
           a AS (SELECT a.shop_id,
                   SUM(CASE WHEN COALESCE(o.direction, a.direction) = 'INCREASE' THEN (CASE WHEN a.type = 'REVERSAL' THEN -a.amount ELSE a.amount END) END) AS increases,
                   SUM(CASE WHEN COALESCE(o.direction, a.direction) = 'REDUCTION' THEN (CASE WHEN a.type = 'REVERSAL' THEN -a.amount ELSE a.amount END) END) AS reductions
                 FROM ${T("shop_balance_adjustments")} a LEFT JOIN ${T("shop_balance_adjustments")} o ON o.id = a.reversal_of_id
                 WHERE a.adjustment_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date GROUP BY a.shop_id)
      SELECT sh.id, sh.name, COALESCE(s.invoices, 0) AS invoices, COALESCE(s.sales, 0) AS sales, COALESCE(p.paid, 0) AS paid,
             COALESCE(a.increases, 0) AS increases, COALESCE(a.reductions, 0) AS reductions
      FROM ${T("shops")} sh LEFT JOIN s ON s.shop_id = sh.id LEFT JOIN p ON p.shop_id = sh.id LEFT JOIN a ON a.shop_id = sh.id`),
    shopBalances(),
  ]);
  const rows = period
    .map((r) => ({ ...r, balance: balances.get(String(r.id)) }))
    .filter((r) => Number(r.invoices) > 0 || D(r.paid).greaterThan(0) || D(r.balance?.outstanding).greaterThan(0) || !D(r.increases).isZero() || !D(r.reductions).isZero())
    .sort((a, b) => Number(b.sales) - Number(a.sales) || String(a.name).localeCompare(String(b.name)));
  const totalSales = Number(sum(rows.map((r) => r.sales)));
  return table({
    title: "Shop performance",
    description: "Period figures (invoices, sales, payments, net adjustments) and the outstanding balance now. Sales are invoices; payments are cash collected.",
    columns: [col("shop", "Shop"), col("invoices", "Invoices", true), col("sales", "Sales", true), col("share", "Share", true), col("paid", "Payments", true), col("increases", "Increases", true), col("reductions", "Reductions", true), col("outstanding", "Outstanding now", true), col("last", "Last payment")],
    rows: rows.map((r) => ({
      shop: text(r.name, `/payments/shops/${r.id}`),
      invoices: int(r.invoices),
      sales: money(f2(r.sales)),
      share: pct(Number(r.sales), totalSales),
      paid: money(f2(r.paid)),
      increases: money(f2(r.increases)),
      reductions: money(f2(r.reductions)),
      outstanding: money(r.balance?.outstanding ?? "0", "strong"),
      last: day(r.balance?.lastPayment),
    })),
    totals: {
      shop: text("Total"),
      invoices: int(rows.reduce((n, r) => n + Number(r.invoices), 0)),
      sales: money(sum(rows.map((r) => r.sales)), "strong"),
      paid: money(sum(rows.map((r) => r.paid))),
      increases: money(sum(rows.map((r) => r.increases))),
      reductions: money(sum(rows.map((r) => r.reductions))),
      outstanding: money(sum(rows.map((r) => r.balance?.outstanding ?? "0")), "strong"),
    },
  });
}

export async function supplierPerformance(f: ReportFilters, tz: string): Promise<ReportTable> {
  type Row = { id: string; name: string; n: number; value: unknown; accepted: unknown; paid: unknown };
  const [period, balances] = await Promise.all([
    q<Row>(Prisma.sql`
      WITH pu AS (SELECT supplier_id, COUNT(*)::int AS n, SUM(total_amount) AS value FROM ${T("purchases")} WHERE status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED') AND purchase_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date GROUP BY supplier_id),
           gr AS (SELECT g.supplier_id, SUM(gl.accepted_value) AS accepted FROM ${T("goods_received_notes")} g JOIN ${T("grn_lines")} gl ON gl.grn_id = g.id
                  WHERE g.status = 'CONFIRMED' AND (g.received_at AT TIME ZONE ${tz})::date BETWEEN ${f.period.from}::date AND ${f.period.to}::date GROUP BY g.supplier_id),
           pa AS (SELECT supplier_id, SUM(amount) AS paid FROM ${T("supplier_payments")} WHERE status = 'POSTED' AND payment_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date GROUP BY supplier_id)
      SELECT s.id, s.name, COALESCE(pu.n, 0) AS n, COALESCE(pu.value, 0) AS value, COALESCE(gr.accepted, 0) AS accepted, COALESCE(pa.paid, 0) AS paid
      FROM ${T("suppliers")} s LEFT JOIN pu ON pu.supplier_id = s.id LEFT JOIN gr ON gr.supplier_id = s.id LEFT JOIN pa ON pa.supplier_id = s.id`),
    supplierBalances(),
  ]);
  const rows = period
    .map((r) => ({ ...r, balance: balances.get(String(r.id)) }))
    .filter((r) => Number(r.n) > 0 || D(r.accepted).greaterThan(0) || D(r.paid).greaterThan(0) || D(r.balance?.outstanding).greaterThan(0))
    .sort((a, b) => Number(b.value) - Number(a.value) || String(a.name).localeCompare(String(b.name)));
  return table({
    title: "Supplier performance",
    description: "Purchases, goods accepted through GRNs and payments in the period; what is owed now. Purchases and GRNs are never payments.",
    columns: [col("supplier", "Supplier"), col("n", "Purchases", true), col("value", "Purchase value", true), col("accepted", "Goods accepted", true), col("paid", "Payments", true), col("outstanding", "Outstanding now", true), col("last", "Last payment")],
    rows: rows.map((r) => ({
      supplier: text(r.name, `/payments/suppliers/${r.id}`),
      n: int(r.n),
      value: money(f2(r.value)),
      accepted: money(f2(r.accepted)),
      paid: money(f2(r.paid)),
      outstanding: money(r.balance?.outstanding ?? "0", "strong"),
      last: day(r.balance?.lastPayment),
    })),
    totals: {
      supplier: text("Total"),
      value: money(sum(rows.map((r) => r.value)), "strong"),
      accepted: money(sum(rows.map((r) => r.accepted))),
      paid: money(sum(rows.map((r) => r.paid))),
      outstanding: money(sum(rows.map((r) => r.balance?.outstanding ?? "0")), "strong"),
    },
  });
}

// ------------------------------------------------------------- outstanding ---

export async function receivables(f: ReportFilters): Promise<ReportTable> {
  const [balances, counts] = await Promise.all([
    shopBalances(f.shop ? [f.shop] : undefined),
    prisma.delivery.groupBy({ by: ["shopId", "paymentStatus"], where: { status: "POSTED", fulfilmentStatus: "DELIVERED", paymentStatus: { not: "PAID" }, ...(f.shop ? { shopId: f.shop } : {}) }, _count: true }),
  ]);
  const count = (shop: string, status: "UNPAID" | "PARTIALLY_PAID") => counts.find((c) => c.shopId === shop && c.paymentStatus === status)?._count ?? 0;
  const rows = [...balances.values()].filter((s) => f.shop || D(s.invoiced).greaterThan(0) || D(s.increases).greaterThan(0)).sort((a, b) => Number(b.outstanding) - Number(a.outstanding) || a.name.localeCompare(b.name));
  return table({
    title: "Shop outstanding",
    description: "Outstanding = valid invoices − valid payments + balance increases − balance reductions (Stage 9 rules), highest first.",
    columns: [col("shop", "Shop"), col("invoiced", "Invoices", true), col("paid", "Payments", true), col("increases", "Increases", true), col("reductions", "Reductions", true), col("outstanding", "Outstanding", true), col("unpaid", "Unpaid invoices", true), col("partial", "Part-paid invoices", true), col("last", "Last payment")],
    rows: rows.map((s) => ({
      shop: text(s.name, `/payments/shops/${s.id}`),
      invoiced: money(s.invoiced),
      paid: money(s.paid),
      increases: money(s.increases),
      reductions: money(s.reductions),
      outstanding: money(s.outstanding, "strong"),
      unpaid: int(count(s.id, "UNPAID")),
      partial: int(count(s.id, "PARTIALLY_PAID")),
      last: day(s.lastPayment),
    })),
    totals: {
      shop: text("Total"),
      invoiced: money(sum(rows.map((r) => r.invoiced))),
      paid: money(sum(rows.map((r) => r.paid))),
      increases: money(sum(rows.map((r) => r.increases))),
      reductions: money(sum(rows.map((r) => r.reductions))),
      outstanding: money(sum(rows.map((r) => r.outstanding)), "strong"),
    },
    empty: "No shop has invoices yet.",
  });
}

export async function payables(f: ReportFilters): Promise<ReportTable> {
  const rows = [...(await supplierBalances(f.supplier ? [f.supplier] : undefined)).values()]
    .filter((s) => f.supplier || D(s.purchased).greaterThan(0))
    .sort((a, b) => Number(b.outstanding) - Number(a.outstanding) || a.name.localeCompare(b.name));
  return table({
    title: "Supplier outstanding",
    description: "Owed = ordered or received purchases − valid payments − supplier credits, highest first.",
    columns: [col("supplier", "Supplier"), col("purchased", "Purchases", true), col("paid", "Payments", true), col("adjusted", "Credits", true), col("outstanding", "Outstanding", true), col("open", "Open purchases", true), col("last", "Last payment")],
    rows: rows.map((s) => ({
      supplier: text(s.name, `/payments/suppliers/${s.id}`),
      purchased: money(s.purchased),
      paid: money(s.paid),
      adjusted: money(s.adjusted),
      outstanding: money(s.outstanding, "strong"),
      open: int(s.openPurchases),
      last: day(s.lastPayment),
    })),
    totals: { supplier: text("Total"), purchased: money(sum(rows.map((r) => r.purchased))), paid: money(sum(rows.map((r) => r.paid))), adjusted: money(sum(rows.map((r) => r.adjusted))), outstanding: money(sum(rows.map((r) => r.outstanding)), "strong") },
    empty: "No supplier has purchases yet.",
  });
}

// ---------------------------------------------------------------- payments ---

export async function payments(f: ReportFilters, side: "shop" | "supplier"): Promise<ReportTable> {
  const params = { q: "", shop: f.shop, supplier: f.supplier, method: f.method, status: statusOf(f.recordStatus) as "" | "POSTED" | "VOIDED", from: f.period.from, to: f.period.to, page: 1 };
  const result = side === "shop" ? await listShopPayments(params, ROW_CAP) : await listSupplierPayments(params, ROW_CAP);
  const party = side === "shop" ? "Shop" : "Supplier";
  return table({
    title: side === "shop" ? "Shop payments" : "Supplier payments",
    description: "Voided payments are listed (struck through) but never counted. A payment over several invoices or purchases is one row.",
    columns: [col("date", "Date"), col("number", "Reference"), col("party", party), col("items", side === "shop" ? "Invoices" : "Purchases"), col("method", "Method"), col("reference", "Transaction ref."), col("status", "Status"), col("amount", "Amount", true)],
    rows: result.rows.map((r) => {
      const voided = r.status === "VOIDED";
      const partyRow = "shop" in r ? r.shop : r.supplier;
      return {
        date: day(r.date),
        number: text(r.number, side === "shop" ? `/payments/received/${r.id}` : `/payments/supplier-payments/${r.id}`, voided ? "muted" : undefined),
        party: text(partyRow.name),
        items: text(r.items.join(", ")),
        method: text(PAYMENT_METHOD_LABEL[r.method]),
        reference: text(r.reference),
        status: text(voided ? "Voided" : "Valid"),
        amount: money(r.amount, voided ? "muted" : undefined),
      };
    }),
    totals: { date: text("Total valid payments"), amount: money(result.sum, "strong") },
    truncated: result.total > ROW_CAP,
  });
}

// ------------------------------------------------------------- adjustments ---

export async function adjustments(f: ReportFilters): Promise<ReportTable> {
  const { rows: all, total } = await listShopAdjustments({ q: "", shop: f.shop, type: f.adjustmentType, direction: f.direction, from: f.period.from, to: f.period.to, page: 1 }, ROW_CAP);
  const rows = all.filter((a) => (f.adjustmentState === "reversed" ? Boolean(a.reversedBy) : f.adjustmentState === "active" ? !a.reversedBy && a.type !== "REVERSAL" : true));
  const originals = rows.filter((r) => r.type !== "REVERSAL");
  const by = (pred: (r: (typeof rows)[number]) => boolean) => sum(originals.filter(pred).map((r) => r.amount));
  const net = sum(rows.map((r) => (r.direction === "INCREASE" ? r.amount : `-${r.amount}`)));
  return table({
    title: "Shop balance adjustments",
    description: "Manual balance increases and reductions. Never cash, never payments, never counted as collections.",
    columns: [col("date", "Date"), col("number", "Reference"), col("shop", "Shop"), col("type", "Type"), col("change", "Change", true), col("before", "Before", true), col("after", "After", true), col("reason", "Reason"), col("by", "By"), col("state", "Status")],
    rows: rows.map((a) => ({
      date: day(a.date),
      number: text(a.number, `/payments/adjustments/${a.id}`),
      shop: text(a.shop.name),
      type: text(`${ADJUSTMENT_TYPE_LABEL[a.type]}${a.reversalOf ? ` of ${a.reversalOf.number}` : ""}`),
      change: { text: `${a.direction === "INCREASE" ? "" : "-"}${a.amount}`, kind: "signed" },
      before: money(a.before),
      after: money(a.after),
      reason: text(a.reason),
      by: text(a.by),
      state: text(a.type === "REVERSAL" ? "Reversal" : a.reversedBy ? `Reversed by ${a.reversedBy.number}` : "Active"),
    })),
    summary: [
      { label: "Balance increases (excluding reversals)", value: by((r) => r.direction === "INCREASE") },
      { label: "Balance reductions (excluding reversals)", value: by((r) => r.direction === "REDUCTION") },
      { label: "of which discounts", value: by((r) => r.type === "DISCOUNT"), indent: true },
      { label: "of which bad debts written off", value: by((r) => r.type === "BAD_DEBT_WRITE_OFF"), indent: true },
      { label: "of which corrections and other", value: by((r) => r.direction === "REDUCTION" && (r.type === "CORRECTION" || r.type === "OTHER")), indent: true },
      { label: "Reversed later (included above)", value: by((r) => Boolean(r.reversedBy)) },
      { label: "Net change to balances (all listed rows, reversals included)", value: net, strong: true },
    ],
    truncated: total > ROW_CAP,
    empty: "No balance adjustments match.",
  });
}

// ---------------------------------------------------------------- expenses ---

export async function expenses(f: ReportFilters): Promise<ReportTable> {
  const { rows, sum: total, byCategory, total: count } = await listExpenses({ q: "", category: f.category, method: f.method, status: statusOf(f.recordStatus) as "" | "POSTED" | "VOIDED", from: f.period.from, to: f.period.to, page: 1 }, ROW_CAP);
  return table({
    title: "Expense history",
    description: "Voided expenses are listed (struck through) but excluded from totals.",
    columns: [col("date", "Date"), col("number", "Reference"), col("category", "Category"), col("description", "Description"), col("payee", "Paid to"), col("method", "Method"), col("reference", "Transaction ref."), col("amount", "Amount", true)],
    rows: rows.map((e) => ({
      date: day(e.date),
      number: text(e.status === "VOIDED" ? `${e.number} (voided)` : e.number, `/expenses/${e.id}`, e.status === "VOIDED" ? "muted" : undefined),
      category: text(e.category.name),
      description: text(e.description),
      payee: text(e.payee),
      method: text(PAYMENT_METHOD_LABEL[e.method]),
      reference: text(e.reference),
      amount: money(e.amount, e.status === "VOIDED" ? "muted" : undefined),
    })),
    totals: { date: text("Total (valid)"), amount: money(total, "strong") },
    summary: byCategory.map((c) => ({ label: c.name, value: c.amount })),
    truncated: count > ROW_CAP,
  });
}

function expenseWhere(f: ReportFilters) {
  return Prisma.sql`e.status = 'POSTED' AND e.expense_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date ${f.category ? Prisma.sql`AND e.category_id = ${f.category}::uuid` : Prisma.empty}`;
}

export async function expensesTrend(f: ReportFilters): Promise<ReportTable> {
  const grain = f.grain || autoGrain(f.period);
  const rows = await q<{ bucket: Date; n: number; amount: unknown }>(Prisma.sql`
    SELECT date_trunc(${grain}, e.expense_date)::date AS bucket, COUNT(*)::int AS n, SUM(e.amount) AS amount FROM ${T("expenses")} e WHERE ${expenseWhere(f)} GROUP BY 1`);
  const by = new Map(rows.map((r) => [r.bucket.toISOString().slice(0, 10), r]));
  return table({
    title: `Expenses by ${grain}`,
    description: "Valid expenses per period.",
    columns: [col("period", grain === "month" ? "Month" : grain === "week" ? "Week starting" : "Date"), col("n", "Expenses", true), col("amount", "Amount", true)],
    rows: buckets(f.period, grain).map((b) => ({ period: grain === "month" ? { text: b.slice(0, 7), kind: "month" } : day(b), n: int(by.get(b)?.n ?? 0), amount: money(f2(by.get(b)?.amount)) })),
    totals: { period: text("Total"), n: int(rows.reduce((n, r) => n + r.n, 0)), amount: money(sum(rows.map((r) => r.amount)), "strong") },
  });
}

export async function expensesByCategory(f: ReportFilters): Promise<ReportTable> {
  const rows = await q<Raw>(Prisma.sql`
    SELECT c.name, COUNT(*)::int AS n, SUM(e.amount) AS amount FROM ${T("expenses")} e JOIN ${T("expense_categories")} c ON c.id = e.category_id
    WHERE ${expenseWhere(f)} GROUP BY c.name ORDER BY SUM(e.amount) DESC`);
  const total = sum(rows.map((r) => r.amount));
  return table({
    title: "Expenses by category",
    description: "Valid expenses per category, largest first.",
    columns: [col("category", "Category"), col("n", "Expenses", true), col("amount", "Amount", true), col("share", "Share", true)],
    rows: rows.map((r) => ({ category: text(r.name), n: int(r.n), amount: money(f2(r.amount)), share: pct(Number(r.amount), Number(total)) })),
    totals: { category: text("Total"), amount: money(total, "strong") },
  });
}

// ---------------------------------------------------------------- cashbook ---

export async function cashbook(f: ReportFilters): Promise<ReportTable> {
  const book = await listCashbook({ q: "", direction: "", type: "", method: f.method, from: f.period.from, to: f.period.to, page: 1 }, null);
  const active = book.rows.filter((r) => !r.reversed && r.type !== "REVERSAL");
  const activeIn = sum(active.filter((r) => r.direction === "IN").map((r) => r.amount));
  const activeOut = sum(active.filter((r) => r.direction === "OUT").map((r) => r.amount));
  return table({
    title: "Cashbook",
    description: book.hasOpening
      ? "Real money only: shop payments in; supplier payments and expenses out. Invoices, purchases, GRNs and balance adjustments never appear. Reversed entries and their reversals are shown but excluded from active totals."
      : "Real money only. No opening balance is recorded, so the running balance starts from zero. Reversed entries and their reversals are excluded from active totals.",
    columns: [col("date", "Date"), col("reference", "Reference"), col("type", "Type"), col("party", "Shop / supplier / category"), col("description", "Description"), col("method", "Method"), col("in", "Money in", true), col("out", "Money out", true), col("balance", "Balance", true)],
    rows: book.rows.map((r) => {
      const struck = r.reversed || r.type === "REVERSAL";
      return {
        date: day(r.date),
        reference: text(r.reference?.label ?? (r.type === "REVERSAL" ? "Reversal" : "Manual"), r.reference?.href, struck ? "muted" : undefined),
        type: text(`${r.type.replaceAll("_", " ").toLowerCase()}${r.reversed ? " (reversed)" : ""}`),
        party: text(r.party?.label),
        description: text(r.description),
        method: text(PAYMENT_METHOD_LABEL[r.method]),
        in: r.direction === "IN" ? money(r.amount, struck ? "muted" : undefined) : { text: "" },
        out: r.direction === "OUT" ? money(r.amount, struck ? "muted" : undefined) : { text: "" },
        balance: money(r.balance),
      };
    }),
    totals: { date: text("Active totals"), in: money(activeIn, "strong"), out: money(activeOut, "strong") },
    summary: [
      { label: "Balance at start of period", value: book.opening },
      { label: "Active money in", value: activeIn },
      { label: "Active money out", value: activeOut },
      { label: "Balance at end of period", value: book.closing, strong: true },
    ],
    truncated: book.total > book.rows.length,
  });
}

// ------------------------------------------------------------------- stock ---

const stockParams = (f: ReportFilters, report: "current" | "low" | "out" | "batches" | "valuation") => ({ report, category: f.category, supplier: f.supplier, type: "" as const, from: f.period.from, to: f.period.to });

export async function stock(f: ReportFilters, report: "current" | "low" | "out"): Promise<ReportTable> {
  const { rows, totalValue } = await getProductStockReport(stockParams(f, report));
  const low = report === "low";
  return table({
    title: report === "current" ? "Current stock" : low ? "Low stock" : "Out of stock",
    description: "Active products. Available = Σ remaining of received batches (accepted GRN quantity − deliveries ± adjustments). Value at each batch's buying price.",
    columns: [
      col("name", "Product"),
      col("si", "Sinhala name"),
      col("sku", "SKU"),
      col("category", "Category"),
      col("available", "Available", true),
      col("unit", "Unit"),
      col("reorder", "Reorder level", true),
      ...(low ? [col("shortage", "Shortage", true)] : []),
      col("batches", "Batches", true),
      ...(report === "current" ? [col("value", "Value (cost)", true)] : []),
      col("status", "Status"),
    ],
    rows: rows.map((r) => ({
      name: text(r.nameEn, `/inventory/products/${r.id}`),
      si: text(r.nameSi),
      sku: text(r.sku),
      category: text(r.category),
      available: qty(r.available),
      unit: text(r.unit),
      reorder: qty(r.reorderLevel),
      shortage: qty(new Prisma.Decimal(r.reorderLevel).minus(r.available).toString()),
      batches: int(r.batches),
      value: money(r.value),
      status: text(STOCK_STATUS_LABEL[r.status]),
    })),
    totals: { name: text(`${rows.length} products`), ...(report === "current" ? { value: money(totalValue, "strong") } : {}) },
    empty: report === "current" ? "No active products." : "No products in this report: stock levels are healthy.",
  });
}

export async function valuation(f: ReportFilters): Promise<ReportTable> {
  const { byProduct, byCategory, total } = await getValuationReport(stockParams(f, "valuation"));
  return table({
    title: "Inventory valuation",
    description: "Σ (remaining quantity × that batch's buying price), rounded per batch. Never an average price.",
    columns: [col("name", "Product"), col("sku", "SKU"), col("quantity", "Quantity", true), col("unit", "Unit"), col("batches", "Batches", true), col("value", "Value (cost)", true), col("share", "Share", true)],
    rows: byProduct.map((g) => ({
      name: text(g.label, g.id ? `/inventory/products/${g.id}` : undefined),
      sku: text(g.sku),
      quantity: qty(g.quantity),
      unit: text(g.unit),
      batches: int(g.batches),
      value: money(g.value),
      share: pct(Number(g.value), Number(total)),
    })),
    totals: { name: text("Total"), value: money(total, "strong") },
    summary: byCategory.map((c) => ({ label: `Category: ${c.label}`, value: c.value })),
  });
}

export async function batchStock(f: ReportFilters): Promise<ReportTable> {
  const { rows: all, truncated } = await getBatchStockReport(stockParams(f, "batches"));
  const rows = f.product ? all.filter((b) => b.product.id === f.product) : all;
  return table({
    title: "Batch-wise stock",
    description: "Every batch holding stock as its own row. Batch value = remaining × the batch's buying price.",
    columns: [col("batch", "Batch"), col("product", "Product"), col("supplier", "Supplier"), col("purchase", "Purchase"), col("grns", "GRNs"), col("received", "Received"), col("initial", "Accepted", true), col("remaining", "Remaining", true), col("unit", "Unit"), col("cost", "Buying price", true), col("value", "Batch value", true)],
    rows: rows.map((b) => ({
      batch: text(b.number, `/inventory/batches/${b.id}`),
      product: text(b.product.nameEn),
      supplier: text(b.supplier.name),
      purchase: text(b.purchase.number),
      grns: text(b.grns.map((g) => g.number).join(", ")),
      received: day(b.receivedAt),
      initial: qty(b.initial),
      remaining: qty(b.remaining),
      unit: text(b.product.unit),
      cost: price(b.unitCost),
      value: money(b.value),
    })),
    totals: { batch: text(`${rows.length} batches`), value: money(sum(rows.map((r) => r.value)), "strong") },
    truncated,
  });
}

export async function movements(f: ReportFilters): Promise<ReportTable> {
  const { rows, truncated } = await listMovementsForReport({ type: f.movementType, product: f.product, from: f.period.from, to: f.period.to }, ROW_CAP);
  const inn = sum(rows.filter((m) => !m.change.startsWith("-")).map((m) => m.change), 3);
  const out = sum(rows.filter((m) => m.change.startsWith("-")).map((m) => m.change.slice(1)), 3);
  return table({
    title: "Stock movements",
    description: "The stock ledger, oldest first. Every change has its reference; history is never edited.",
    columns: [col("date", "Date"), col("type", "Movement"), col("reference", "Reference"), col("product", "Product"), col("batch", "Batch"), col("in", "Qty in", true), col("out", "Qty out", true), col("before", "Before", true), col("after", "After", true), col("unit", "Unit"), col("reason", "Reason"), col("by", "By")],
    rows: rows.map((m) => ({
      date: day(m.day),
      type: text(MOVEMENT_LABEL[m.kind]),
      reference: text(m.reference?.label, m.reference?.href),
      product: text(m.product.nameEn),
      batch: text(m.batch.number, `/inventory/batches/${m.batch.id}`),
      in: m.change.startsWith("-") ? { text: "" } : qty(m.change),
      out: m.change.startsWith("-") ? qty(m.change.slice(1)) : { text: "" },
      before: qty(m.before),
      after: qty(m.after),
      unit: text(m.product.unit),
      reason: text(m.reason),
      by: text(m.by),
    })),
    totals: f.product ? { date: text("Totals"), in: qty(inn), out: qty(out) } : { date: text(`${rows.length} movements`) },
    truncated,
  });
}

export { MOVEMENT_LABEL };
