import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { sqlTable as T } from "@/lib/db/sql";
import { shopBalances, supplierBalances } from "@/lib/finance/queries";
import { getFinanceOverview } from "@/lib/finance/reports";
import { Prisma } from "@/lib/generated/prisma/client";
import { getInventorySummary } from "@/lib/inventory/queries";
import { prisma } from "@/lib/prisma";
import { type Period, autoGrain, buckets } from "./period";

/**
 * Reports & Analytics dashboard data (Stage 10): KPIs for the period, trends
 * per day / week / month, rankings and balances. Every figure comes from the
 * same rules as the reports (valid invoices, batch COGS, cash from payments).
 */

const q = <R,>(sql: Prisma.Sql) => prisma.$queryRaw<R[]>(sql);
const n = (v: unknown) => Number(v ?? 0);
const key = (d: Date) => d.toISOString().slice(0, 10);

export type TrendPoint = { bucket: string; values: Record<string, number> };
export type Ranked = { id: string; label: string; value: number; href?: string };

export async function getAnalytics(period: Period) {
  await verifySession();
  const grain = autoGrain(period);
  const range = Prisma.sql`BETWEEN ${period.from}::date AND ${period.to}::date`;
  const [overview, inventory, sales, collections, purchases, topProducts, topShops, shops, suppliers] = await Promise.all([
    getFinanceOverview(period),
    getInventorySummary(),
    q<{ b: Date; sales: unknown; cogs: unknown }>(Prisma.sql`
      SELECT date_trunc(${grain}, delivery_date)::date AS b, SUM(total_amount) AS sales, SUM(cogs_amount) AS cogs
      FROM ${T("deliveries")} WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date ${range} GROUP BY 1`),
    q<{ b: Date; amount: unknown }>(Prisma.sql`
      SELECT date_trunc(${grain}, payment_date)::date AS b, SUM(amount) AS amount FROM ${T("customer_payments")} WHERE status = 'POSTED' AND payment_date ${range} GROUP BY 1`),
    q<{ b: Date; amount: unknown }>(Prisma.sql`
      SELECT date_trunc(${grain}, purchase_date)::date AS b, SUM(total_amount) AS amount FROM ${T("purchases")}
      WHERE status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED') AND purchase_date ${range} GROUP BY 1`),
    q<{ id: string; name: string; si: string | null; sales: unknown; qty: unknown; unit: string }>(Prisma.sql`
      SELECT l.product_id::text AS id, MIN(p.product_name_en) AS name, MIN(p.product_name_si) AS si, SUM(l.line_total) AS sales, SUM(l.quantity) AS qty, MIN(u.symbol) AS unit
      FROM ${T("delivery_lines")} l JOIN ${T("deliveries")} d ON d.id = l.delivery_id AND l.replaced_at IS NULL JOIN ${T("products")} p ON p.id = l.product_id JOIN ${T("units")} u ON u.id = p.unit_id
      WHERE d.status = 'POSTED' AND d.fulfilment_status = 'DELIVERED' AND d.delivery_date ${range} GROUP BY l.product_id ORDER BY SUM(l.line_total) DESC LIMIT 8`),
    q<{ id: string; name: string; sales: unknown }>(Prisma.sql`
      SELECT d.shop_id::text AS id, MIN(s.name) AS name, SUM(d.total_amount) AS sales
      FROM ${T("deliveries")} d JOIN ${T("shops")} s ON s.id = d.shop_id WHERE d.status = 'POSTED' AND d.fulfilment_status = 'DELIVERED' AND d.delivery_date ${range}
      GROUP BY d.shop_id ORDER BY SUM(d.total_amount) DESC LIMIT 8`),
    shopBalances(),
    supplierBalances(),
  ]);
  const S = new Map(sales.map((r) => [key(r.b), r]));
  const C = new Map(collections.map((r) => [key(r.b), r]));
  const P = new Map(purchases.map((r) => [key(r.b), r]));
  const trend: TrendPoint[] = buckets(period, grain).map((b) => ({
    bucket: b,
    values: {
      sales: n(S.get(b)?.sales),
      collections: n(C.get(b)?.amount),
      gross: n(S.get(b)?.sales) - n(S.get(b)?.cogs),
      purchases: n(P.get(b)?.amount),
    },
  }));
  const ranked = <T extends { id: string; name: string }>(rows: T[], value: (r: T) => number, href: (id: string) => string): Ranked[] => rows.map((r) => ({ id: r.id, label: r.name, value: value(r), href: href(r.id) }));
  const s = overview.summary;
  const active = inventory.activeProducts;
  return {
    period,
    grain,
    kpis: {
      sales: s.sales,
      invoices: s.invoices,
      averageInvoice: s.invoices > 0 ? new Prisma.Decimal(s.sales).div(s.invoices).toFixed(2) : "0.00",
      collections: s.collections,
      grossProfit: s.grossProfit,
      grossMargin: n(s.sales) > 0 ? (n(s.grossProfit) / n(s.sales)) * 100 : null,
      netProfit: s.netProfit,
      purchases: s.purchases,
      supplierPayments: s.supplierPayments,
      expenses: s.expenses,
      receivables: overview.receivables.outstanding,
      payables: overview.payables.outstanding,
      inventoryValue: inventory.value,
    },
    trend,
    topProducts: topProducts.map((r) => ({ id: r.id, label: r.name, sublabel: r.si, value: n(r.sales), href: `/products/${r.id}` })),
    topShops: ranked(topShops, (r) => n(r.sales), (id) => `/payments/shops/${id}`),
    expensesByCategory: overview.expenses.byCategory.map((c, i) => ({ id: String(i), label: c.name, value: n(c.amount) })),
    shopOutstanding: [...shops.values()]
      .filter((x) => n(x.outstanding) > 0)
      .sort((a, b) => n(b.outstanding) - n(a.outstanding))
      .slice(0, 8)
      .map((x) => ({ id: x.id, label: x.name, value: n(x.outstanding), href: `/payments/shops/${x.id}` })),
    supplierOutstanding: [...suppliers.values()]
      .filter((x) => n(x.outstanding) > 0)
      .sort((a, b) => n(b.outstanding) - n(a.outstanding))
      .slice(0, 8)
      .map((x) => ({ id: x.id, label: x.name, value: n(x.outstanding), href: `/payments/suppliers/${x.id}` })),
    stock: { inStock: Math.max(0, active - inventory.lowStock - inventory.outOfStock), low: inventory.lowStock, out: inventory.outOfStock, active },
  };
}

export type Analytics = Awaited<ReturnType<typeof getAnalytics>>;
