import "server-only";

import { sqlTable as T } from "@/lib/db/sql";
import { type ReportTable, getFinanceReport, parseFinanceReportParams } from "@/lib/finance/reports";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { col, day, int, money, pct, price, qty, sum, table, text } from "./cells";
import type { ReportFilters } from "./filters";
import { autoGrain, buckets } from "./period";

/**
 * Profit reports. COGS is the sum of each delivered line's own
 * unit_cost_snapshot × quantity (Stage 8): batch-specific, never averaged.
 * Valid (posted) invoices only. Net profit = gross − discounts − bad debts −
 * operating expenses (decision T65); supplier payments and collections never
 * enter profit.
 */

const q = <R,>(sql: Prisma.Sql) => prisma.$queryRaw<R[]>(sql);
const f2 = (v: unknown) => new Prisma.Decimal(String(v ?? 0)).toFixed(2);
const margin = (profit: unknown, sales: unknown) => pct(Number(profit), Number(sales));

export async function profitLoss(f: ReportFilters): Promise<ReportTable> {
  const params = parseFinanceReportParams({ report: "profit-loss" }, f.period);
  const result = await getFinanceReport({ ...params, from: f.period.from, to: f.period.to });
  if ("statement" in result || "needsShop" in result) throw new Error("unexpected report");
  return result;
}

export async function profitTrend(f: ReportFilters): Promise<ReportTable> {
  const grain = f.grain || autoGrain(f.period);
  const range = Prisma.sql`BETWEEN ${f.period.from}::date AND ${f.period.to}::date`;
  const [sales, exp, adj] = await Promise.all([
    q<{ b: Date; sales: unknown; cogs: unknown; n: number }>(Prisma.sql`
      SELECT date_trunc(${grain}, delivery_date)::date AS b, SUM(total_amount) AS sales, SUM(cogs_amount) AS cogs, COUNT(*)::int AS n
      FROM ${T("deliveries")} WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date ${range} GROUP BY 1`),
    q<{ b: Date; amount: unknown }>(Prisma.sql`
      SELECT date_trunc(${grain}, expense_date)::date AS b, SUM(amount) AS amount FROM ${T("expenses")} WHERE status = 'POSTED' AND expense_date ${range} GROUP BY 1`),
    q<{ b: Date; discounts: unknown; bad: unknown }>(Prisma.sql`
      SELECT date_trunc(${grain}, a.adjustment_date)::date AS b,
             SUM(CASE WHEN a.type = 'DISCOUNT' THEN a.amount WHEN a.type = 'REVERSAL' AND o.type = 'DISCOUNT' THEN -a.amount ELSE 0 END) AS discounts,
             SUM(CASE WHEN a.type = 'BAD_DEBT_WRITE_OFF' THEN a.amount WHEN a.type = 'REVERSAL' AND o.type = 'BAD_DEBT_WRITE_OFF' THEN -a.amount ELSE 0 END) AS bad
      FROM ${T("shop_balance_adjustments")} a LEFT JOIN ${T("shop_balance_adjustments")} o ON o.id = a.reversal_of_id
      WHERE a.adjustment_date ${range} GROUP BY 1`),
  ]);
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const S = new Map(sales.map((r) => [key(r.b), r]));
  const E = new Map(exp.map((r) => [key(r.b), r]));
  const A = new Map(adj.map((r) => [key(r.b), r]));
  const rows = buckets(f.period, grain).map((b) => {
    const s = S.get(b);
    const gross = new Prisma.Decimal(String(s?.sales ?? 0)).minus(String(s?.cogs ?? 0));
    const net = gross.minus(String(A.get(b)?.discounts ?? 0)).minus(String(A.get(b)?.bad ?? 0)).minus(String(E.get(b)?.amount ?? 0));
    return { b, sales: f2(s?.sales), cogs: f2(s?.cogs), gross: gross.toFixed(2), discounts: f2(A.get(b)?.discounts), bad: f2(A.get(b)?.bad), expenses: f2(E.get(b)?.amount), net: net.toFixed(2), n: s?.n ?? 0 };
  });
  const t = (k: keyof (typeof rows)[number]) => sum(rows.map((r) => r[k]));
  return table({
    title: `Profit by ${grain}`,
    description: "Gross profit = sales − batch COGS. Net profit = gross − discounts − bad debts − operating expenses. Collections and supplier payments are not profit items.",
    columns: [
      col("period", grain === "month" ? "Month" : grain === "week" ? "Week starting" : "Date"),
      col("n", "Invoices", true),
      col("sales", "Sales", true),
      col("cogs", "COGS", true),
      col("gross", "Gross profit", true),
      col("margin", "Margin", true),
      col("discounts", "Discounts", true),
      col("bad", "Bad debts", true),
      col("expenses", "Expenses", true),
      col("net", "Net profit", true),
    ],
    rows: rows.map((r) => ({
      period: grain === "month" ? { text: r.b.slice(0, 7), kind: "month" } : day(r.b),
      n: int(r.n),
      sales: money(r.sales),
      cogs: money(r.cogs),
      gross: money(r.gross, "strong"),
      margin: margin(r.gross, r.sales),
      discounts: money(r.discounts),
      bad: money(r.bad),
      expenses: money(r.expenses),
      net: money(r.net, Number(r.net) < 0 ? "negative" : "strong"),
    })),
    totals: {
      period: text("Total"),
      n: int(rows.reduce((n, r) => n + r.n, 0)),
      sales: money(t("sales"), "strong"),
      cogs: money(t("cogs")),
      gross: money(t("gross"), "strong"),
      margin: margin(t("gross"), t("sales")),
      discounts: money(t("discounts")),
      bad: money(t("bad")),
      expenses: money(t("expenses")),
      net: money(t("net"), "strong"),
    },
  });
}

export async function profitBy(f: ReportFilters, by: "product" | "shop" | "batch"): Promise<ReportTable> {
  const c: Prisma.Sql[] = [Prisma.sql`d.status = 'POSTED'`, Prisma.sql`d.fulfilment_status = 'DELIVERED'`, Prisma.sql`d.delivery_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date`];
  if (f.shop) c.push(Prisma.sql`d.shop_id = ${f.shop}::uuid`);
  if (f.product) c.push(Prisma.sql`l.product_id = ${f.product}::uuid`);
  if (f.category) c.push(Prisma.sql`pr.category_id = ${f.category}::uuid`);
  if (f.supplier) c.push(Prisma.sql`b.supplier_id = ${f.supplier}::uuid`);
  const key = by === "product" ? Prisma.sql`l.product_id` : by === "shop" ? Prisma.sql`d.shop_id` : Prisma.sql`l.batch_id`;
  const rows = await q<{ id: string; name: string; sku: string | null; batch: string | null; supplier: string | null; unit: string | null; cost: unknown; qty: unknown; lines: number; sales: unknown; cogs: unknown }>(Prisma.sql`
    SELECT ${key}::text AS id,
           ${by === "shop" ? Prisma.sql`MIN(sh.name)` : Prisma.sql`MIN(pr.product_name_en)`} AS name, MIN(pr.sku) AS sku, MIN(b.batch_number) AS batch, MIN(s.name) AS supplier,
           MIN(u.symbol) AS unit, MIN(l.unit_cost_snapshot) AS cost, SUM(l.quantity) AS qty, COUNT(*)::int AS lines, SUM(l.line_total) AS sales, SUM(l.line_cost) AS cogs
    FROM ${T("deliveries")} d JOIN ${T("delivery_lines")} l ON l.delivery_id = d.id AND l.replaced_at IS NULL JOIN ${T("products")} pr ON pr.id = l.product_id
         JOIN ${T("units")} u ON u.id = pr.unit_id JOIN ${T("stock_batches")} b ON b.id = l.batch_id JOIN ${T("suppliers")} s ON s.id = b.supplier_id JOIN ${T("shops")} sh ON sh.id = d.shop_id
    WHERE ${Prisma.join(c, " AND ")} GROUP BY ${key} ORDER BY SUM(l.line_total) - SUM(l.line_cost) DESC`);
  const totalSales = sum(rows.map((r) => r.sales));
  const totalCogs = sum(rows.map((r) => r.cogs));
  const gross = new Prisma.Decimal(totalSales).minus(totalCogs).toFixed(2);
  return table({
    title: `Gross profit by ${by}`,
    description:
      by === "batch"
        ? "Every batch sold from, at its own buying price: the same product from two batches is two rows."
        : "Sales − cost of goods, where cost is each delivered line at its own batch buying price (never an average).",
    columns: [
      ...(by === "batch" ? [col("batch", "Batch"), col("product", "Product"), col("supplier", "Supplier"), col("cost", "Buying price", true)] : [col("name", by === "shop" ? "Shop" : "Product")]),
      ...(by === "product" ? [col("sku", "SKU")] : []),
      ...(by === "shop" ? [col("lines", "Invoice lines", true)] : [col("qty", "Qty sold", true), col("unit", "Unit")]),
      col("sales", "Sales", true),
      col("cogs", "COGS", true),
      col("profit", "Gross profit", true),
      col("margin", "Margin", true),
    ],
    rows: rows.map((r) => {
      const profit = new Prisma.Decimal(String(r.sales)).minus(String(r.cogs));
      return {
        name: text(r.name, by === "shop" ? `/payments/shops/${r.id}` : `/products/${r.id}`),
        batch: text(r.batch, `/inventory/batches/${r.id}`),
        product: text(r.name),
        supplier: text(r.supplier),
        cost: price(r.cost),
        sku: text(r.sku),
        lines: int(r.lines),
        qty: qty(r.qty),
        unit: text(r.unit),
        sales: money(f2(r.sales)),
        cogs: money(f2(r.cogs)),
        profit: money(profit.toFixed(2), profit.isNegative() ? "negative" : "strong"),
        margin: margin(profit.toFixed(2), r.sales),
      };
    }),
    totals: { name: text("Total"), batch: text("Total"), sales: money(totalSales, "strong"), cogs: money(totalCogs), profit: money(gross, "strong"), margin: margin(gross, totalSales) },
  });
}
