import "server-only";

import { sqlTable as T } from "@/lib/db/sql";
import type { ReportTable } from "@/lib/finance/reports";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { PURCHASE_STATUS_LABEL } from "@/lib/purchases/rules";
import { PAYMENT_STATUS_LABEL } from "@/lib/finance/rules";
import { ROW_CAP, col, day, int, money, pct, price, qty, sum, table, text } from "./cells";
import type { ReportFilters } from "./filters";
import { autoGrain, buckets } from "./period";

/**
 * Sales, purchase and GRN reports (Stage 10). Aggregated in PostgreSQL;
 * detail reports are capped at ROW_CAP rows (the page says so). Sales are
 * VALID invoices only (POSTED) unless the voided status is asked for;
 * purchases are committed orders (ordered / received) unless a status is
 * chosen; GRNs are confirmed unless voided is asked for.
 */

type Raw = Record<string, unknown>;
const q = <R extends Raw>(sql: Prisma.Sql) => prisma.$queryRaw<R[]>(sql);
const f2 = (v: unknown) => new Prisma.Decimal(String(v ?? 0)).toFixed(2);

// ------------------------------------------------------------------ sales ---

function salesWhere(f: ReportFilters, opts: { lines: boolean } = { lines: true }): Prisma.Sql {
  // Sales are delivered orders only, on their delivery date (T135); an order still waiting for
  // delivery (or cancelled before it) was never a sale.
  const c: Prisma.Sql[] = [Prisma.sql`d.delivery_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date`, Prisma.sql`d.fulfilment_status = 'DELIVERED'`];
  if (f.invoiceStatus === "posted") c.push(Prisma.sql`d.status = 'POSTED'`);
  if (f.invoiceStatus === "voided") c.push(Prisma.sql`d.status = 'VOIDED'`);
  if (f.shop) c.push(Prisma.sql`d.shop_id = ${f.shop}::uuid`);
  if (f.paymentStatus) c.push(Prisma.sql`d.payment_status::text = ${f.paymentStatus} AND d.status = 'POSTED'`);
  if (opts.lines && f.product) c.push(Prisma.sql`l.product_id = ${f.product}::uuid`);
  if (opts.lines && f.category) c.push(Prisma.sql`pr.category_id = ${f.category}::uuid`);
  return Prisma.join(c, " AND ");
}

const SALES_FROM = Prisma.sql`${T("deliveries")} d JOIN ${T("delivery_lines")} l ON l.delivery_id = d.id AND l.replaced_at IS NULL JOIN ${T("products")} pr ON pr.id = l.product_id`;

export async function salesTrend(f: ReportFilters): Promise<ReportTable> {
  const grain = f.grain || autoGrain(f.period);
  const rows = await q<{ bucket: Date; invoices: number; qty: unknown; sales: unknown }>(Prisma.sql`
    SELECT date_trunc(${grain}, d.delivery_date)::date AS bucket, COUNT(DISTINCT d.id)::int AS invoices, SUM(l.quantity) AS qty, SUM(l.line_total) AS sales
    FROM ${SALES_FROM} WHERE ${salesWhere(f)} GROUP BY 1`);
  const byBucket = new Map(rows.map((r) => [r.bucket.toISOString().slice(0, 10), r]));
  const all = buckets(f.period, grain).map((b) => ({ b, r: byBucket.get(b) }));
  const totalSales = sum(rows.map((r) => r.sales));
  const totalInvoices = (await q<{ n: number }>(Prisma.sql`SELECT COUNT(DISTINCT d.id)::int AS n FROM ${SALES_FROM} WHERE ${salesWhere(f)}`))[0]?.n ?? 0;
  const top = await q<{ name: string; sales: unknown }>(Prisma.sql`
    SELECT MIN(l.product_name_en_snapshot) AS name, SUM(l.line_total) AS sales FROM ${SALES_FROM} WHERE ${salesWhere(f)} GROUP BY l.product_id ORDER BY 2 DESC LIMIT 5`);
  const topShops = await q<{ name: string; sales: unknown }>(Prisma.sql`
    SELECT MIN(d.shop_name_snapshot) AS name, SUM(l.line_total) AS sales FROM ${SALES_FROM} WHERE ${salesWhere(f)} GROUP BY d.shop_id ORDER BY 2 DESC LIMIT 5`);
  return table({
    title: `Sales by ${grain}`,
    description: "Valid (posted) invoices only. Revenue is invoiced sales; collections are separate (see Payments).",
    columns: [col("period", grain === "month" ? "Month" : grain === "week" ? "Week starting" : "Date"), col("invoices", "Invoices", true), col("qty", "Quantity (all units)", true), col("sales", "Sales", true), col("avg", "Average per invoice", true)],
    rows: all.map(({ b, r }) => ({
      period: grain === "month" ? { text: b.slice(0, 7), kind: "month" } : day(b),
      invoices: int(r?.invoices ?? 0),
      qty: qty(r?.qty ?? 0),
      sales: money(f2(r?.sales)),
      avg: money(r && r.invoices > 0 ? new Prisma.Decimal(String(r.sales)).div(r.invoices).toFixed(2) : "0"),
    })),
    totals: {
      period: text("Total"),
      invoices: int(totalInvoices),
      qty: qty(sum(rows.map((r) => r.qty), 3)),
      sales: money(totalSales, "strong"),
      avg: money(totalInvoices > 0 ? new Prisma.Decimal(totalSales).div(totalInvoices).toFixed(2) : "0"),
    },
    summary: [
      ...top.map((t, i) => ({ label: `Top product ${i + 1}: ${t.name}`, value: f2(t.sales) })),
      ...topShops.map((t, i) => ({ label: `Top shop ${i + 1}: ${t.name}`, value: f2(t.sales) })),
    ],
  });
}

export async function salesLines(f: ReportFilters): Promise<ReportTable> {
  const rows = await q<Raw>(Prisma.sql`
    SELECT d.id, d.invoice_number, d.delivery_date, d.shop_name_snapshot AS shop, d.status::text AS status, d.payment_status::text AS payment,
           d.total_amount, d.paid_amount, d.total_amount - d.paid_amount - d.adjusted_amount AS outstanding,
           l.product_name_en_snapshot AS name, l.product_name_si_snapshot AS si, l.sku_snapshot AS sku, l.quantity, l.unit_name_snapshot AS unit,
           l.distributor_unit_price, l.line_total
    FROM ${SALES_FROM} WHERE ${salesWhere(f)}
    ORDER BY d.delivery_date DESC, d.invoice_number DESC, l.line_no LIMIT ${ROW_CAP + 1}`);
  const shown = rows.slice(0, ROW_CAP);
  return table({
    title: "Sales detail",
    description: "One row per invoice line (a product delivered from two batches appears twice). Invoice total, paid and outstanding repeat on each line of the same invoice.",
    columns: [
      col("invoice", "Invoice"),
      col("date", "Date"),
      col("shop", "Shop"),
      col("product", "Product"),
      col("si", "Sinhala name"),
      col("sku", "SKU"),
      col("qty", "Qty", true),
      col("unit", "Unit"),
      col("price", "Selling price", true),
      col("total", "Line total", true),
      col("invoiceTotal", "Invoice total", true),
      col("payment", "Payment"),
      col("paid", "Paid", true),
      col("outstanding", "Outstanding", true),
    ],
    rows: shown.map((r) => ({
      invoice: text(r.status === "VOIDED" ? `${r.invoice_number} (voided)` : r.invoice_number, `/deliveries/${r.id}`, r.status === "VOIDED" ? "muted" : undefined),
      date: day(r.delivery_date instanceof Date ? r.delivery_date.toISOString() : r.delivery_date),
      shop: text(r.shop),
      product: text(r.name),
      si: text(r.si),
      sku: text(r.sku),
      qty: qty(r.quantity),
      unit: text(r.unit),
      price: money(r.distributor_unit_price),
      total: money(r.line_total),
      invoiceTotal: money(r.total_amount),
      payment: text(r.status === "VOIDED" ? "Voided" : PAYMENT_STATUS_LABEL[r.payment as keyof typeof PAYMENT_STATUS_LABEL]),
      paid: money(r.paid_amount),
      outstanding: money(r.status === "VOIDED" ? "0" : r.outstanding),
    })),
    totals: { invoice: text(`${shown.length} lines`), total: money(sum(shown.filter((r) => r.status !== "VOIDED").map((r) => r.line_total)), "strong") },
    truncated: rows.length > ROW_CAP,
  });
}

export async function salesBy(f: ReportFilters, by: "shop" | "product" | "category"): Promise<ReportTable> {
  const key = by === "shop" ? Prisma.sql`d.shop_id` : by === "product" ? Prisma.sql`l.product_id` : Prisma.sql`pr.category_id`;
  const rows = await q<{ id: string | null; name: string | null; si: string | null; sku: string | null; unit: string | null; category: string | null; invoices: number; qty: unknown; sales: unknown; last: Date | null }>(Prisma.sql`
    SELECT ${key}::text AS id,
           ${by === "shop" ? Prisma.sql`MIN(s.name)` : by === "product" ? Prisma.sql`MIN(pr.product_name_en)` : Prisma.sql`MIN(c.name)`} AS name,
           MIN(pr.product_name_si) AS si, MIN(pr.sku) AS sku, MIN(u.symbol) AS unit, MIN(c.name) AS category,
           COUNT(DISTINCT d.id)::int AS invoices, SUM(l.quantity) AS qty, SUM(l.line_total) AS sales, MAX(d.delivery_date) AS last
    FROM ${SALES_FROM} JOIN ${T("shops")} s ON s.id = d.shop_id JOIN ${T("units")} u ON u.id = pr.unit_id LEFT JOIN ${T("categories")} c ON c.id = pr.category_id
    WHERE ${salesWhere(f)} GROUP BY ${key} ORDER BY SUM(l.line_total) DESC`);
  const total = sum(rows.map((r) => r.sales));
  const t = Number(total);
  const label = by === "shop" ? "Shop" : by === "product" ? "Product" : "Category";
  return table({
    title: `Sales by ${by}`,
    description: "Valid (posted) invoices only, highest revenue first.",
    columns: [
      col("name", label),
      ...(by === "product" ? [col("si", "Sinhala name"), col("sku", "SKU"), col("category", "Category"), col("qty", "Quantity", true), col("unit", "Unit")] : []),
      col("invoices", "Invoices", true),
      col("sales", "Sales", true),
      col("share", "Share", true),
      ...(by === "product" ? [col("avg", "Avg. selling price", true)] : []),
      ...(by === "shop" ? [col("avgInvoice", "Average invoice", true), col("last", "Last invoice")] : []),
    ],
    rows: rows.map((r) => ({
      name: text(r.name ?? "Uncategorised", by === "shop" ? `/payments/shops/${r.id}` : by === "product" ? `/products/${r.id}` : undefined),
      si: text(r.si),
      sku: text(r.sku),
      category: text(r.category),
      qty: qty(r.qty),
      unit: text(r.unit),
      invoices: int(r.invoices),
      sales: money(f2(r.sales)),
      share: pct(Number(r.sales), t),
      avg: money(Number(r.qty) > 0 ? new Prisma.Decimal(String(r.sales)).div(String(r.qty)).toFixed(2) : "0"),
      avgInvoice: money(r.invoices > 0 ? new Prisma.Decimal(String(r.sales)).div(r.invoices).toFixed(2) : "0"),
      last: day(r.last?.toISOString()),
    })),
    totals: { name: text("Total"), sales: money(total, "strong") },
  });
}

export async function invoices(f: ReportFilters, voidedOnly = false): Promise<ReportTable> {
  const where = voidedOnly ? Prisma.sql`d.delivery_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date AND d.status = 'VOIDED' AND d.fulfilment_status = 'DELIVERED' ${f.shop ? Prisma.sql`AND d.shop_id = ${f.shop}::uuid` : Prisma.empty}` : salesWhere(f, { lines: false });
  const rows = await q<Raw>(Prisma.sql`
    SELECT d.id, d.invoice_number, d.delivery_date, d.shop_name_snapshot AS shop, d.status::text AS status, d.payment_status::text AS payment,
           d.total_amount, d.paid_amount, d.adjusted_amount, d.total_amount - d.paid_amount - d.adjusted_amount AS outstanding,
           d.voided_at, d.void_reason, u.name AS voided_by, (SELECT COUNT(*)::int FROM ${T("delivery_lines")} l WHERE l.delivery_id = d.id AND l.replaced_at IS NULL) AS lines
    FROM ${T("deliveries")} d LEFT JOIN ${T("users")} u ON u.id = d.voided_by_id
    WHERE ${where} ORDER BY d.delivery_date DESC, d.invoice_number DESC LIMIT ${ROW_CAP + 1}`);
  const shown = rows.slice(0, ROW_CAP);
  if (voidedOnly) {
    return table({
      title: "Cancelled (voided) invoices",
      description: "Voided deliveries: their stock went back to the original batches; they are never counted as sales.",
      columns: [col("invoice", "Invoice"), col("date", "Invoice date"), col("shop", "Shop"), col("total", "Invoice total", true), col("voided", "Voided on"), col("by", "By"), col("reason", "Reason")],
      rows: shown.map((r) => ({
        invoice: text(r.invoice_number, `/deliveries/${r.id}`),
        date: day((r.delivery_date as Date).toISOString()),
        shop: text(r.shop),
        total: money(r.total_amount),
        voided: day((r.voided_at as Date | null)?.toISOString()),
        by: text(r.voided_by),
        reason: text(r.void_reason),
      })),
      totals: { invoice: text(`${shown.length} invoices`), total: money(sum(shown.map((r) => r.total_amount))) },
      truncated: rows.length > ROW_CAP,
    });
  }
  const valid = shown.filter((r) => r.status === "POSTED");
  return table({
    title: "Invoice history",
    description: "Totals count valid (posted) invoices only; voided invoices are listed for history.",
    columns: [col("invoice", "Invoice"), col("date", "Date"), col("shop", "Shop"), col("lines", "Lines", true), col("total", "Total", true), col("paid", "Paid", true), col("adjusted", "Adjusted", true), col("outstanding", "Outstanding", true), col("payment", "Payment"), col("status", "Status")],
    rows: shown.map((r) => {
      const voided = r.status === "VOIDED";
      return {
        invoice: text(r.invoice_number, `/deliveries/${r.id}`, voided ? "muted" : undefined),
        date: day((r.delivery_date as Date).toISOString()),
        shop: text(r.shop),
        lines: int(r.lines),
        total: money(r.total_amount, voided ? "muted" : undefined),
        paid: money(r.paid_amount),
        adjusted: money(r.adjusted_amount),
        outstanding: money(voided ? "0" : r.outstanding),
        payment: text(voided ? "—" : PAYMENT_STATUS_LABEL[r.payment as keyof typeof PAYMENT_STATUS_LABEL]),
        status: text(voided ? "Voided" : "Delivered"),
      };
    }),
    totals: {
      invoice: text(`${valid.length} valid invoices`),
      total: money(sum(valid.map((r) => r.total_amount)), "strong"),
      paid: money(sum(valid.map((r) => r.paid_amount))),
      adjusted: money(sum(valid.map((r) => r.adjusted_amount))),
      outstanding: money(sum(valid.map((r) => r.outstanding)), "strong"),
    },
    truncated: rows.length > ROW_CAP,
  });
}

// -------------------------------------------------------------- purchases ---

function purchaseWhere(f: ReportFilters, withLines = true): Prisma.Sql {
  const c: Prisma.Sql[] = [Prisma.sql`p.purchase_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date`];
  c.push(f.purchaseStatus ? Prisma.sql`p.status::text = ${f.purchaseStatus}` : Prisma.sql`p.status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED')`);
  if (f.supplier) c.push(Prisma.sql`p.supplier_id = ${f.supplier}::uuid`);
  if (withLines && f.product) c.push(Prisma.sql`pl.product_id = ${f.product}::uuid`);
  if (withLines && f.category) c.push(Prisma.sql`pr.category_id = ${f.category}::uuid`);
  return Prisma.join(c, " AND ");
}
const PURCHASE_FROM = Prisma.sql`${T("purchases")} p JOIN ${T("purchase_lines")} pl ON pl.purchase_id = p.id JOIN ${T("products")} pr ON pr.id = pl.product_id JOIN ${T("units")} u ON u.id = pr.unit_id`;

export async function purchaseLines(f: ReportFilters): Promise<ReportTable> {
  const rows = await q<Raw>(Prisma.sql`
    SELECT p.id, p.purchase_number, p.purchase_date, p.status::text AS status, s.name AS supplier, pl.product_name_en_snapshot AS name, pl.sku_snapshot AS sku,
           pl.quantity, pl.received_quantity, pl.closed_quantity, pl.quantity - pl.received_quantity - pl.closed_quantity AS remaining, u.symbol AS unit,
           pl.unit_cost, pl.line_total, p.total_amount, p.payment_status::text AS payment,
           EXISTS (SELECT 1 FROM ${T("purchase_adjustments")} a WHERE a.purchase_id = p.id AND a.type = 'PAID_BEFORE_SYSTEM' AND a.status = 'POSTED') AS already_paid
    FROM ${PURCHASE_FROM} JOIN ${T("suppliers")} s ON s.id = p.supplier_id
    WHERE ${purchaseWhere(f)} ORDER BY p.purchase_date DESC, p.purchase_number DESC, pl.line_no LIMIT ${ROW_CAP + 1}`);
  const shown = rows.slice(0, ROW_CAP);
  return table({
    title: "Purchase detail",
    description: "One row per purchase line. Remaining = ordered − received − closed short. Creating a purchase is not a payment; receiving goods is not a payment.",
    columns: [
      col("purchase", "Purchase"),
      col("date", "Date"),
      col("supplier", "Supplier"),
      col("product", "Product"),
      col("sku", "SKU"),
      col("ordered", "Ordered", true),
      col("received", "Received", true),
      col("closed", "Closed short", true),
      col("remaining", "Remaining", true),
      col("unit", "Unit"),
      col("cost", "Buying price", true),
      col("total", "Line total", true),
      col("purchaseTotal", "Purchase total", true),
      col("status", "Status"),
      col("payment", "Payment"),
    ],
    rows: shown.map((r) => ({
      purchase: text(r.purchase_number, `/purchases/${r.id}`),
      date: day((r.purchase_date as Date).toISOString()),
      supplier: text(r.supplier),
      product: text(r.name),
      sku: text(r.sku),
      ordered: qty(r.quantity),
      received: qty(r.received_quantity),
      closed: qty(r.closed_quantity),
      remaining: qty(r.remaining),
      unit: text(r.unit),
      cost: price(r.unit_cost),
      total: money(r.line_total),
      purchaseTotal: money(r.total_amount),
      status: text(PURCHASE_STATUS_LABEL[r.status as keyof typeof PURCHASE_STATUS_LABEL]),
      // Credit, partly paid, paid by payments, or already paid before the ERP (T122: no cash).
      payment: text(r.already_paid && r.payment === "PAID" ? "Already paid (before ERP)" : r.payment === "UNPAID" ? "Credit / unpaid" : PAYMENT_STATUS_LABEL[r.payment as keyof typeof PAYMENT_STATUS_LABEL]),
    })),
    totals: { purchase: text(`${shown.length} lines`), total: money(sum(shown.map((r) => r.line_total)), "strong") },
    truncated: rows.length > ROW_CAP,
  });
}

export async function purchasesTrend(f: ReportFilters): Promise<ReportTable> {
  const grain = f.grain || autoGrain(f.period);
  const [heads, lines] = await Promise.all([
    q<{ bucket: Date; n: number; value: unknown }>(Prisma.sql`
      SELECT date_trunc(${grain}, p.purchase_date)::date AS bucket, COUNT(*)::int AS n, SUM(p.total_amount) AS value
      FROM ${T("purchases")} p WHERE ${purchaseWhere(f, false)} GROUP BY 1`),
    q<{ bucket: Date; ordered: unknown; received: unknown }>(Prisma.sql`
      SELECT date_trunc(${grain}, p.purchase_date)::date AS bucket, SUM(pl.quantity) AS ordered, SUM(pl.received_quantity) AS received
      FROM ${PURCHASE_FROM} WHERE ${purchaseWhere(f, false)} GROUP BY 1`),
  ]);
  const h = new Map(heads.map((r) => [r.bucket.toISOString().slice(0, 10), r]));
  const l = new Map(lines.map((r) => [r.bucket.toISOString().slice(0, 10), r]));
  return table({
    title: `Purchases by ${grain}`,
    description: "Purchases recorded (ordered or received). Supplier payments are separate.",
    columns: [col("period", grain === "month" ? "Month" : grain === "week" ? "Week starting" : "Date"), col("count", "Purchases", true), col("value", "Value", true), col("ordered", "Ordered qty", true), col("received", "Received qty", true)],
    rows: buckets(f.period, grain).map((b) => ({
      period: grain === "month" ? { text: b.slice(0, 7), kind: "month" } : day(b),
      count: int(h.get(b)?.n ?? 0),
      value: money(f2(h.get(b)?.value)),
      ordered: qty(l.get(b)?.ordered ?? 0),
      received: qty(l.get(b)?.received ?? 0),
    })),
    totals: {
      period: text("Total"),
      count: int(heads.reduce((n, r) => n + r.n, 0)),
      value: money(sum(heads.map((r) => r.value)), "strong"),
      ordered: qty(sum(lines.map((r) => r.ordered), 3)),
      received: qty(sum(lines.map((r) => r.received), 3)),
    },
  });
}

export async function purchasesBySupplier(f: ReportFilters): Promise<ReportTable> {
  const rows = await q<Raw>(Prisma.sql`
    SELECT s.id, s.name, COUNT(*)::int AS n, SUM(p.total_amount) AS value, SUM(p.paid_amount) AS paid, SUM(p.adjusted_amount) AS adjusted,
           SUM(p.total_amount - p.paid_amount - p.adjusted_amount) AS outstanding,
           COALESCE(SUM((SELECT SUM(gl.accepted_value) FROM ${T("grn_lines")} gl JOIN ${T("goods_received_notes")} g ON g.id = gl.grn_id WHERE g.purchase_id = p.id AND g.status = 'CONFIRMED')), 0) AS accepted
    FROM ${T("purchases")} p JOIN ${T("suppliers")} s ON s.id = p.supplier_id
    WHERE ${purchaseWhere(f, false)} GROUP BY s.id, s.name ORDER BY SUM(p.total_amount) DESC`);
  return table({
    title: "Purchases by supplier",
    description: "Purchases dated in the period: value, goods accepted through GRNs, paid, credits and what is still owed on them.",
    columns: [col("supplier", "Supplier"), col("n", "Purchases", true), col("value", "Value", true), col("accepted", "Goods accepted", true), col("paid", "Paid", true), col("adjusted", "Credits", true), col("outstanding", "Outstanding", true)],
    rows: rows.map((r) => ({
      supplier: text(r.name, `/payments/suppliers/${r.id}`),
      n: int(r.n),
      value: money(f2(r.value)),
      accepted: money(f2(r.accepted)),
      paid: money(f2(r.paid)),
      adjusted: money(f2(r.adjusted)),
      outstanding: money(f2(r.outstanding)),
    })),
    totals: {
      supplier: text("Total"),
      value: money(sum(rows.map((r) => r.value)), "strong"),
      accepted: money(sum(rows.map((r) => r.accepted))),
      paid: money(sum(rows.map((r) => r.paid))),
      adjusted: money(sum(rows.map((r) => r.adjusted))),
      outstanding: money(sum(rows.map((r) => r.outstanding)), "strong"),
    },
  });
}

export async function purchasesByProduct(f: ReportFilters): Promise<ReportTable> {
  const rows = await q<Raw>(Prisma.sql`
    SELECT pr.id, MIN(pr.product_name_en) AS name, MIN(pr.sku) AS sku, MIN(u.symbol) AS unit, COUNT(DISTINCT p.id)::int AS n,
           SUM(pl.quantity) AS ordered, SUM(pl.received_quantity) AS received, SUM(pl.closed_quantity) AS closed,
           SUM(pl.quantity - pl.received_quantity - pl.closed_quantity) AS pending, SUM(pl.line_total) AS value
    FROM ${PURCHASE_FROM} WHERE ${purchaseWhere(f)} GROUP BY pr.id ORDER BY SUM(pl.line_total) DESC`);
  return table({
    title: "Purchases by product",
    description: "Ordered, received, closed-short and pending quantity and value per product (each purchase line is its own batch at its own price).",
    columns: [col("name", "Product"), col("sku", "SKU"), col("n", "Purchases", true), col("ordered", "Ordered", true), col("received", "Received", true), col("closed", "Closed short", true), col("pending", "Pending", true), col("unit", "Unit"), col("value", "Value", true)],
    rows: rows.map((r) => ({
      name: text(r.name, `/products/${r.id}`),
      sku: text(r.sku),
      n: int(r.n),
      ordered: qty(r.ordered),
      received: qty(r.received),
      closed: qty(r.closed),
      pending: qty(r.pending),
      unit: text(r.unit),
      value: money(f2(r.value)),
    })),
    totals: { name: text("Total"), value: money(sum(rows.map((r) => r.value)), "strong") },
  });
}

export async function purchaseStatus(f: ReportFilters): Promise<ReportTable> {
  const rows = await q<Raw>(Prisma.sql`
    SELECT p.status::text AS status, COUNT(DISTINCT p.id)::int AS n, SUM(p.total_amount) FILTER (WHERE pl.line_no = 1) AS value,
           SUM(pl.quantity) AS ordered, SUM(pl.received_quantity) AS received
    FROM ${T("purchases")} p LEFT JOIN ${T("purchase_lines")} pl ON pl.purchase_id = p.id
    WHERE p.purchase_date BETWEEN ${f.period.from}::date AND ${f.period.to}::date ${f.supplier ? Prisma.sql`AND p.supplier_id = ${f.supplier}::uuid` : Prisma.empty}
    GROUP BY p.status ORDER BY p.status`);
  return table({
    title: "Purchases by status",
    description: "Every purchase dated in the period, by status. Drafts and cancelled purchases owe nothing.",
    columns: [col("status", "Status"), col("n", "Purchases", true), col("value", "Value", true), col("ordered", "Ordered qty", true), col("received", "Received qty", true)],
    rows: rows.map((r) => ({
      status: text(PURCHASE_STATUS_LABEL[r.status as keyof typeof PURCHASE_STATUS_LABEL]),
      n: int(r.n),
      value: money(f2(r.value)),
      ordered: qty(r.ordered ?? 0),
      received: qty(r.received ?? 0),
    })),
    totals: { status: text("Total"), n: int(rows.reduce((n, r) => n + Number(r.n), 0)), value: money(sum(rows.map((r) => r.value))) },
  });
}

export async function purchasesOutstanding(f: ReportFilters): Promise<ReportTable> {
  const rows = await q<Raw>(Prisma.sql`
    SELECT p.id, p.purchase_number, p.purchase_date, p.status::text AS status, p.payment_status::text AS payment, s.name AS supplier,
           p.total_amount, p.paid_amount, p.adjusted_amount, p.total_amount - p.paid_amount - p.adjusted_amount AS outstanding
    FROM ${T("purchases")} p JOIN ${T("suppliers")} s ON s.id = p.supplier_id
    WHERE p.status IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED') AND p.payment_status <> 'PAID' ${f.supplier ? Prisma.sql`AND p.supplier_id = ${f.supplier}::uuid` : Prisma.empty}
    ORDER BY p.purchase_date, p.purchase_number`);
  return table({
    title: "Outstanding purchases",
    description: "Purchases not fully paid, oldest first: total − payments − supplier credits.",
    columns: [col("purchase", "Purchase"), col("date", "Date"), col("supplier", "Supplier"), col("status", "Status"), col("total", "Total", true), col("paid", "Paid", true), col("adjusted", "Credits", true), col("outstanding", "Outstanding", true), col("payment", "Payment")],
    rows: rows.map((r) => ({
      purchase: text(r.purchase_number, `/purchases/${r.id}`),
      date: day((r.purchase_date as Date).toISOString()),
      supplier: text(r.supplier),
      status: text(PURCHASE_STATUS_LABEL[r.status as keyof typeof PURCHASE_STATUS_LABEL]),
      total: money(r.total_amount),
      paid: money(r.paid_amount),
      adjusted: money(r.adjusted_amount),
      outstanding: money(r.outstanding, "strong"),
      payment: text(PAYMENT_STATUS_LABEL[r.payment as keyof typeof PAYMENT_STATUS_LABEL]),
    })),
    totals: { purchase: text(`${rows.length} purchases`), total: money(sum(rows.map((r) => r.total_amount))), outstanding: money(sum(rows.map((r) => r.outstanding)), "strong") },
  });
}

// -------------------------------------------------------------------- GRN ---

function grnWhere(f: ReportFilters, tz: string, extra?: Prisma.Sql): Prisma.Sql {
  const c: Prisma.Sql[] = [Prisma.sql`(g.received_at AT TIME ZONE ${tz})::date BETWEEN ${f.period.from}::date AND ${f.period.to}::date`];
  c.push(f.grnStatus === "voided" ? Prisma.sql`g.status = 'VOIDED'` : f.grnStatus === "all" ? Prisma.sql`g.status <> 'DRAFT'` : Prisma.sql`g.status = 'CONFIRMED'`);
  if (f.supplier) c.push(Prisma.sql`g.supplier_id = ${f.supplier}::uuid`);
  if (f.product) c.push(Prisma.sql`gl.product_id = ${f.product}::uuid`);
  if (extra) c.push(extra);
  return Prisma.join(c, " AND ");
}
const GRN_FROM = Prisma.sql`${T("goods_received_notes")} g JOIN ${T("grn_lines")} gl ON gl.grn_id = g.id JOIN ${T("purchases")} p ON p.id = g.purchase_id JOIN ${T("suppliers")} s ON s.id = g.supplier_id JOIN ${T("products")} pr ON pr.id = gl.product_id JOIN ${T("units")} u ON u.id = pr.unit_id`;

export async function grnLines(f: ReportFilters, tz: string, mode: "all" | "discrepancies" | "damaged" = "all"): Promise<ReportTable> {
  const extra =
    mode === "discrepancies"
      ? Prisma.sql`(gl.quantity_damaged > 0 OR gl.quantity_rejected > 0 OR gl.closes_line OR gl.discrepancy_note IS NOT NULL)`
      : mode === "damaged"
        ? Prisma.sql`(gl.quantity_damaged > 0 OR gl.quantity_rejected > 0)`
        : undefined;
  const rows = await q<Raw>(Prisma.sql`
    SELECT g.id, g.grn_number, (g.received_at AT TIME ZONE ${tz})::date AS day, g.status::text AS status, p.purchase_number, s.name AS supplier,
           gl.product_name_en_snapshot AS name, gl.sku_snapshot AS sku, u.symbol AS unit, gl.quantity_expected, gl.quantity_received, gl.quantity_accepted,
           gl.quantity_damaged, gl.quantity_rejected, gl.quantity_short, gl.closes_line, gl.unit_cost, gl.accepted_value, gl.discrepancy_note,
           ROUND(gl.quantity_damaged * gl.unit_cost, 2) AS damaged_value, ROUND(gl.quantity_rejected * gl.unit_cost, 2) AS rejected_value, us.name AS received_by
    FROM ${GRN_FROM} JOIN ${T("users")} us ON us.id = g.received_by_id
    WHERE ${grnWhere(f, tz, extra)} ORDER BY g.received_at DESC, g.grn_number DESC, gl.line_no LIMIT ${ROW_CAP + 1}`);
  const shown = rows.slice(0, ROW_CAP);
  const title = mode === "discrepancies" ? "GRN discrepancies" : mode === "damaged" ? "Damaged and rejected goods" : "GRN history";
  const base = [
    col("grn", "GRN"),
    col("date", "Received"),
    col("purchase", "Purchase"),
    col("supplier", "Supplier"),
    col("product", "Product"),
    col("ordered", "Ordered (this GRN)", true),
    col("delivered", "Delivered", true),
    col("accepted", "Accepted", true),
    col("damaged", "Damaged", true),
    col("rejected", "Rejected", true),
    col("short", "Short", true),
    col("unit", "Unit"),
    col("cost", "Buying price", true),
  ];
  const tail = mode === "damaged" ? [col("damagedValue", "Damaged value", true), col("rejectedValue", "Rejected value", true)] : mode === "discrepancies" ? [col("note", "Note")] : [col("acceptedValue", "Accepted value", true), col("by", "Received by")];
  return table({
    title,
    description:
      mode === "damaged"
        ? "Damaged and rejected quantities never became stock; values are at the line's buying price."
        : "Only the ACCEPTED quantity became stock. Short = expected in this GRN − delivered (a closed short won't be delivered).",
    columns: [...base, ...tail],
    rows: shown.map((r) => ({
      grn: text(r.status === "VOIDED" ? `${r.grn_number} (voided)` : r.grn_number, `/grn/${r.id}`, r.status === "VOIDED" ? "muted" : undefined),
      date: day((r.day as Date).toISOString()),
      purchase: text(r.purchase_number),
      supplier: text(r.supplier),
      product: text(r.name),
      ordered: qty(r.quantity_expected),
      delivered: qty(r.quantity_received),
      accepted: qty(r.quantity_accepted),
      damaged: qty(r.quantity_damaged),
      rejected: qty(r.quantity_rejected),
      short: { text: `${r.quantity_short}${r.closes_line ? " (closed)" : ""}` },
      unit: text(r.unit),
      cost: price(r.unit_cost),
      acceptedValue: money(r.accepted_value),
      damagedValue: money(r.damaged_value),
      rejectedValue: money(r.rejected_value),
      note: text(r.discrepancy_note),
      by: text(r.received_by),
    })),
    totals: {
      grn: text(`${shown.length} lines`),
      acceptedValue: money(sum(shown.map((r) => r.accepted_value)), "strong"),
      damagedValue: money(sum(shown.map((r) => r.damaged_value)), "strong"),
      rejectedValue: money(sum(shown.map((r) => r.rejected_value)), "strong"),
    },
    truncated: rows.length > ROW_CAP,
  });
}

export async function grnBy(f: ReportFilters, tz: string, by: "supplier" | "product"): Promise<ReportTable> {
  const key = by === "supplier" ? Prisma.sql`s.id` : Prisma.sql`pr.id`;
  const rows = await q<Raw>(Prisma.sql`
    SELECT ${key}::text AS id, ${by === "supplier" ? Prisma.sql`MIN(s.name)` : Prisma.sql`MIN(pr.product_name_en)`} AS name, MIN(u.symbol) AS unit,
           COUNT(DISTINCT g.id)::int AS grns, SUM(gl.quantity_received) AS received, SUM(gl.quantity_accepted) AS accepted,
           SUM(gl.quantity_damaged) AS damaged, SUM(gl.quantity_rejected) AS rejected, SUM(gl.quantity_short) FILTER (WHERE gl.closes_line) AS short,
           SUM(gl.accepted_value) AS value
    FROM ${GRN_FROM} WHERE ${grnWhere(f, tz)} GROUP BY ${key} ORDER BY SUM(gl.accepted_value) DESC`);
  const isProduct = by === "product";
  return table({
    title: `GRN by ${by}`,
    description: isProduct ? "Quantities per product in its unit." : "Quantities add up every unit received from the supplier (mixed units); the accepted value is exact.",
    columns: [
      col("name", isProduct ? "Product" : "Supplier"),
      col("grns", "GRNs", true),
      col("received", "Delivered", true),
      col("accepted", "Accepted", true),
      col("damaged", "Damaged", true),
      col("rejected", "Rejected", true),
      col("short", "Closed short", true),
      ...(isProduct ? [col("unit", "Unit")] : []),
      col("value", "Accepted value", true),
    ],
    rows: rows.map((r) => ({
      name: text(r.name, isProduct ? `/products/${r.id}` : `/payments/suppliers/${r.id}`),
      grns: int(r.grns),
      received: qty(r.received),
      accepted: qty(r.accepted),
      damaged: qty(r.damaged),
      rejected: qty(r.rejected),
      short: qty(r.short ?? 0),
      unit: text(r.unit),
      value: money(f2(r.value)),
    })),
    totals: { name: text("Total"), value: money(sum(rows.map((r) => r.value)), "strong") },
  });
}

export async function grnPartial(f: ReportFilters, tz: string): Promise<ReportTable> {
  const rows = await q<Raw>(Prisma.sql`
    SELECT p.id, p.purchase_number, p.purchase_date, s.name AS supplier, pl.product_name_en_snapshot AS name, u.symbol AS unit,
           pl.quantity, pl.received_quantity, pl.closed_quantity, pl.quantity - pl.received_quantity - pl.closed_quantity AS remaining,
           (SELECT MAX((g.received_at AT TIME ZONE ${tz})::date) FROM ${T("goods_received_notes")} g JOIN ${T("grn_lines")} gl ON gl.grn_id = g.id
            WHERE gl.purchase_line_id = pl.id AND g.status = 'CONFIRMED') AS last_grn
    FROM ${PURCHASE_FROM} JOIN ${T("suppliers")} s ON s.id = p.supplier_id
    WHERE p.status = 'PARTIALLY_RECEIVED' AND pl.quantity - pl.received_quantity - pl.closed_quantity > 0 ${f.supplier ? Prisma.sql`AND p.supplier_id = ${f.supplier}::uuid` : Prisma.empty}
    ORDER BY p.purchase_date, p.purchase_number, pl.line_no`);
  return table({
    title: "Partial deliveries",
    description: "Lines of partly received purchases still waiting for goods (remaining = ordered − received − closed short).",
    columns: [col("purchase", "Purchase"), col("date", "Ordered on"), col("supplier", "Supplier"), col("product", "Product"), col("ordered", "Ordered", true), col("received", "Received", true), col("closed", "Closed short", true), col("remaining", "Remaining", true), col("unit", "Unit"), col("last", "Last GRN")],
    rows: rows.map((r) => ({
      purchase: text(r.purchase_number, `/purchases/${r.id}`),
      date: day((r.purchase_date as Date).toISOString()),
      supplier: text(r.supplier),
      product: text(r.name),
      ordered: qty(r.quantity),
      received: qty(r.received_quantity),
      closed: qty(r.closed_quantity),
      remaining: qty(r.remaining),
      unit: text(r.unit),
      last: day((r.last_grn as Date | null)?.toISOString()),
    })),
    empty: "No purchase is waiting for the rest of its goods.",
  });
}
