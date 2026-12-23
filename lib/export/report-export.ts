import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { getBusinessContext } from "@/lib/business-context";
import type { getShopStatement } from "@/lib/finance/queries";
import { periodOf } from "@/lib/finance/queries";
import { type Cell, type ReportTable, getFinanceReport, parseFinanceReportParams } from "@/lib/finance/reports";
import { formatCalendarDate, formatDateTime } from "@/lib/format";
import { getBatchStockReport, getMovementReport, getProductStockReport, getValuationReport, parseReportParams } from "@/lib/inventory/queries";
import { MOVEMENT_LABEL, STOCK_STATUS_LABEL } from "@/lib/inventory/rules";
import type { RawSearchParams } from "@/lib/list-params";
import { calendarDateIn } from "@/lib/time";
import { type XlsxSheet, type XlsxValue, buildXlsx, xlsxFileName } from "./xlsx";

/**
 * Excel export of the on-screen reports: the SAME report builders feed the
 * page and the workbook, so the numbers always match what the owner sees.
 */

function value(cell: Cell | undefined, numericColumn: boolean): XlsxValue {
  if (!cell || cell.text === "" || cell.text === "—") return null;
  switch (cell.kind) {
    case "money":
    case "signed":
      return { t: "number", v: Number(cell.text), style: "money" };
    case "price":
      return { t: "number", v: Number(cell.text), style: "price" };
    case "qty":
      return { t: "number", v: Number(cell.text), style: "qty" };
    case "date":
      return { t: "date", v: cell.text };
    case "month":
      return { t: "text", v: cell.text };
    default:
      if (numericColumn && /^-?\d+$/.test(cell.text)) return { t: "number", v: Number(cell.text), style: "int" };
      return { t: "text", v: cell.text };
  }
}

export function tableToSheet(table: ReportTable, heading: string[]): XlsxSheet {
  const numeric = table.columns.map((c) => c.align === "right");
  return {
    name: table.title,
    heading: [table.title, ...heading, table.description],
    columns: table.columns.map((c) => ({ label: c.label, width: c.align === "right" ? 16 : c.key === "description" || c.key === "reason" || c.key === "items" ? 44 : 24 })),
    rows: table.rows.map((row) => table.columns.map((c, i) => value(row[c.key], numeric[i]))),
    totals: table.totals ? table.columns.map((c, i) => value(table.totals![c.key], numeric[i])) : undefined,
    summary: table.summary?.map((line) => ({ label: line.label.trim(), value: { t: "number", v: Number(line.value), style: "money" }, bold: line.strong })),
  };
}

function statementTable(st: NonNullable<Awaited<ReturnType<typeof getShopStatement>>>): ReportTable {
  const money = (v: string | null): Cell => (v === null ? { text: "" } : { text: v, kind: "money" });
  return {
    title: `Statement ${st.shop.name}`,
    description: "Charges: invoices and balance increases. Credits: payments and balance reductions. Voided invoices and payments are not included.",
    columns: [
      { key: "date", label: "Date" },
      { key: "reference", label: "Reference" },
      { key: "details", label: "Details" },
      { key: "debit", label: "Charges", align: "right" },
      { key: "credit", label: "Credits", align: "right" },
      { key: "balance", label: "Balance", align: "right" },
    ],
    rows: [
      { date: { text: st.from, kind: "date" }, details: { text: "Opening balance" }, balance: money(st.opening) },
      ...st.lines.map((l) => ({ date: { text: l.day, kind: "date" as const }, reference: { text: l.reference }, details: { text: l.description }, debit: money(l.debit), credit: money(l.credit), balance: money(l.balance) })),
    ],
    totals: { date: { text: "Closing balance" }, debit: money(st.debits), credit: money(st.credits), balance: money(st.closing) },
    empty: "",
  };
}

const INVENTORY_TITLES = {
  current: "Current stock",
  batches: "Batch-wise stock",
  movements: "Stock movements",
  low: "Low stock",
  out: "Out of stock",
  valuation: "Stock valuation",
} as const;

async function inventoryTable(raw: RawSearchParams, today: string): Promise<{ table: ReportTable; extra: ReportTable[]; period: string | null }> {
  const params = parseReportParams(raw, today);
  const title = INVENTORY_TITLES[params.report];
  switch (params.report) {
    case "current":
    case "low":
    case "out": {
      const { rows, totalValue } = await getProductStockReport(params);
      return {
        period: null,
        extra: [],
        table: {
          title,
          description: "Active products, available quantity (Σ remaining of received batches) and value at batch buying cost.",
          columns: [
            { key: "name", label: "Product" },
            { key: "si", label: "Sinhala name" },
            { key: "sku", label: "Code" },
            { key: "category", label: "Category" },
            { key: "available", label: "Available", align: "right" },
            { key: "unit", label: "Unit" },
            { key: "reorder", label: "Reorder level", align: "right" },
            { key: "batches", label: "Batches", align: "right" },
            { key: "value", label: "Value (cost)", align: "right" },
            { key: "status", label: "Status" },
          ],
          rows: rows.map((r) => ({
            name: { text: r.nameEn },
            si: { text: r.nameSi ?? "" },
            sku: { text: r.sku ?? "" },
            category: { text: r.category ?? "" },
            available: { text: r.available, kind: "qty" },
            unit: { text: r.unit },
            reorder: { text: r.reorderLevel, kind: "qty" },
            batches: { text: String(r.batches) },
            value: { text: r.value, kind: "money" },
            status: { text: STOCK_STATUS_LABEL[r.status] },
          })),
          totals: { name: { text: `${rows.length} products` }, value: { text: totalValue, kind: "money" } },
          empty: "",
        },
      };
    }
    case "batches": {
      const { rows, totalValue } = await getBatchStockReport(params);
      return {
        period: null,
        extra: [],
        table: {
          title,
          description: "Every batch holding stock, with its supplier, purchase, buying price and value.",
          columns: [
            { key: "batch", label: "Batch" },
            { key: "product", label: "Product" },
            { key: "sku", label: "Code" },
            { key: "supplier", label: "Supplier" },
            { key: "purchase", label: "Purchase" },
            { key: "grns", label: "GRNs" },
            { key: "initial", label: "Original", align: "right" },
            { key: "remaining", label: "Remaining", align: "right" },
            { key: "unit", label: "Unit" },
            { key: "cost", label: "Buying price", align: "right" },
            { key: "recommended", label: "Recommended", align: "right" },
            { key: "value", label: "Value (cost)", align: "right" },
          ],
          rows: rows.map((b) => ({
            batch: { text: b.number },
            product: { text: b.product.nameEn },
            sku: { text: b.product.sku ?? "" },
            supplier: { text: b.supplier.name },
            purchase: { text: b.purchase.number },
            grns: { text: b.grns.map((g) => g.number).join(", ") },
            initial: { text: b.initial, kind: "qty" },
            remaining: { text: b.remaining, kind: "qty" },
            unit: { text: b.product.unit },
            cost: { text: b.unitCost, kind: "price" },
            recommended: { text: b.recommendedPrice, kind: "price" },
            value: { text: b.value, kind: "money" },
          })),
          totals: { batch: { text: `${rows.length} batches` }, value: { text: totalValue, kind: "money" } },
          empty: "",
        },
      };
    }
    case "movements": {
      const { rows, totals } = await getMovementReport(params);
      return {
        period: `${formatCalendarDate(params.from)} – ${formatCalendarDate(params.to)}`,
        extra: [
          {
            title: "Movement totals",
            description: "Count and net quantity per movement type in the period.",
            columns: [
              { key: "type", label: "Movement" },
              { key: "count", label: "Count", align: "right" },
              { key: "quantity", label: "Net quantity", align: "right" },
            ],
            rows: [...totals.entries()].map(([kind, t]) => ({
              type: { text: MOVEMENT_LABEL[kind as keyof typeof MOVEMENT_LABEL] ?? kind },
              count: { text: String(t.count) },
              quantity: { text: t.quantity, kind: "qty" },
            })),
            empty: "",
          },
        ],
        table: {
          title,
          description: "Every stock increase and decrease in the period, per batch, with the quantity before and after.",
          columns: [
            { key: "date", label: "Date" },
            { key: "type", label: "Movement" },
            { key: "reference", label: "Reference" },
            { key: "product", label: "Product" },
            { key: "batch", label: "Batch" },
            { key: "before", label: "Before", align: "right" },
            { key: "change", label: "Change", align: "right" },
            { key: "after", label: "After", align: "right" },
            { key: "unit", label: "Unit" },
            { key: "by", label: "By" },
            { key: "reason", label: "Reason" },
          ],
          rows: rows.map((m) => ({
            date: { text: m.day, kind: "date" },
            type: { text: MOVEMENT_LABEL[m.kind] },
            reference: { text: m.reference?.label ?? "" },
            product: { text: m.product.nameEn },
            batch: { text: m.batch.number },
            before: { text: m.before, kind: "qty" },
            change: { text: m.change, kind: "qty" },
            after: { text: m.after, kind: "qty" },
            unit: { text: m.product.unit },
            by: { text: m.by },
            reason: { text: m.reason ?? "" },
          })),
          empty: "",
        },
      };
    }
    case "valuation": {
      const { byProduct, byCategory, bySupplier, total } = await getValuationReport(params);
      const group = (label: string, rows: { label: string; batches: number; value: string }[]): ReportTable => ({
        title: `Valuation by ${label}`,
        description: "",
        columns: [
          { key: "label", label: label[0].toUpperCase() + label.slice(1) },
          { key: "batches", label: "Batches", align: "right" },
          { key: "value", label: "Value (cost)", align: "right" },
        ],
        rows: rows.map((r) => ({ label: { text: r.label }, batches: { text: String(r.batches) }, value: { text: r.value, kind: "money" } })),
        totals: { label: { text: "Total" }, value: { text: total, kind: "money" } },
        empty: "",
      });
      return {
        period: null,
        extra: [group("category", byCategory), group("supplier", bySupplier)],
        table: {
          title,
          description: "Stock value at buying cost: remaining quantity × batch buying price, per batch, rounded to the cent.",
          columns: [
            { key: "label", label: "Product" },
            { key: "sku", label: "Code" },
            { key: "quantity", label: "Quantity", align: "right" },
            { key: "unit", label: "Unit" },
            { key: "batches", label: "Batches", align: "right" },
            { key: "value", label: "Value (cost)", align: "right" },
          ],
          rows: byProduct.map((g) => ({
            label: { text: g.label },
            sku: { text: g.sku ?? "" },
            quantity: { text: g.quantity, kind: "qty" },
            unit: { text: g.unit ?? "" },
            batches: { text: String(g.batches) },
            value: { text: g.value, kind: "money" },
          })),
          totals: { label: { text: "Total" }, value: { text: total, kind: "money" } },
          empty: "",
        },
      };
    }
  }
}

/** Builds the workbook for the report described by the query string. */
export async function exportReport(raw: RawSearchParams): Promise<{ bytes: Uint8Array; fileName: string } | { error: string }> {
  await verifySession();
  const business = await getBusinessContext();
  const generated = `Generated ${formatDateTime(new Date().toISOString(), business.timezone)}`;
  const name = business.businessName ?? "Retail Distribution";
  const scope = typeof raw.scope === "string" ? raw.scope : "finance";

  if (scope === "inventory") {
    const today = calendarDateIn(business.timezone);
    const { table, extra, period } = await inventoryTable(raw, today);
    const heading = [name, ...(period ? [period] : []), generated, "Internal report: shows buying costs."];
    return { bytes: buildXlsx([tableToSheet(table, heading), ...extra.map((t) => tableToSheet(t, [name]))]), fileName: xlsxFileName(table.title, today) };
  }

  const period = await periodOf(raw);
  const params = parseFinanceReportParams(raw, period);
  const result = await getFinanceReport(params);
  if ("needsShop" in result) return { error: "Choose a shop for the statement." };
  const table = "statement" in result ? statementTable(result.statement) : result;
  const usesPeriod = !["receivables", "payables"].includes(params.report);
  const periodText = usesPeriod ? `${formatCalendarDate(params.from)} – ${formatCalendarDate(params.to)}` : "As of now";
  return {
    bytes: buildXlsx([tableToSheet(table, [name, periodText, generated, "Internal report: shows costs and profit."])]),
    fileName: xlsxFileName(table.title, usesPeriod ? params.from : "", usesPeriod ? params.to : period.today),
  };
}
