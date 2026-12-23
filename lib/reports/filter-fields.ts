import { ADJUSTMENT_TYPE_LABEL, DIRECTION_LABEL, PAYMENT_METHOD_LABEL, PAYMENT_STATUS_LABEL } from "@/lib/finance/rules";
import { MOVEMENT_LABEL } from "@/lib/inventory/rules";
import { PURCHASE_STATUS_LABEL } from "@/lib/purchases/rules";
import type { FilterKey } from "./catalog";
import type { ReportFilters } from "./filters";
import { PERIOD_LABEL } from "./period";

/**
 * How each report filter appears: its URL parameter, its label and (for the
 * fixed lists) its options. Pure, so the filter bar, the printed heading and
 * the exported file describe the filters the same way. The first option of
 * each list is the default (its value is left out of the URL).
 */

export type Option = { value: string; label: string };
export type EntityOptions = { shops: Option[]; suppliers: Option[]; products: Option[]; categories: Option[]; expenseCategories: Option[] };

type Field = { param: string; label: string; options: (o: EntityOptions, category: string) => Option[] };

const fixed = (first: Option, entries: Record<string, string>) => () => [first, ...Object.entries(entries).map(([value, label]) => ({ value, label }))];

export const FILTER_FIELDS: Record<Exclude<FilterKey, "period">, Field> = {
  shop: { param: "shop", label: "Shop", options: (o) => [{ value: "", label: "All shops" }, ...o.shops] },
  supplier: { param: "supplier", label: "Supplier", options: (o) => [{ value: "", label: "All suppliers" }, ...o.suppliers] },
  product: { param: "product", label: "Product", options: (o) => [{ value: "", label: "All products" }, ...o.products] },
  category: {
    param: "category",
    label: "Category",
    options: (o, category) => (category === "expenses" ? [{ value: "", label: "All expense categories" }, ...o.expenseCategories] : [{ value: "", label: "All categories" }, ...o.categories]),
  },
  invoiceStatus: { param: "status", label: "Invoice status", options: fixed({ value: "posted", label: "Valid invoices" }, { voided: "Voided only", all: "Valid and voided" }) },
  paymentStatus: { param: "payment", label: "Payment status", options: fixed({ value: "", label: "Any payment status" }, PAYMENT_STATUS_LABEL) },
  purchaseStatus: { param: "pstatus", label: "Purchase status", options: fixed({ value: "", label: "Any purchase status" }, PURCHASE_STATUS_LABEL) },
  grnStatus: { param: "status", label: "GRN status", options: fixed({ value: "confirmed", label: "Confirmed GRNs" }, { voided: "Voided only", all: "Confirmed and voided" }) },
  recordStatus: { param: "status", label: "Status", options: fixed({ value: "all", label: "Posted and voided" }, { posted: "Posted only", voided: "Voided only" }) },
  movementType: { param: "type", label: "Movement type", options: fixed({ value: "", label: "All movements" }, MOVEMENT_LABEL) },
  method: { param: "method", label: "Method", options: fixed({ value: "", label: "Any method" }, PAYMENT_METHOD_LABEL) },
  adjustmentType: { param: "type", label: "Adjustment type", options: fixed({ value: "", label: "All types" }, ADJUSTMENT_TYPE_LABEL) },
  direction: { param: "direction", label: "Direction", options: fixed({ value: "", label: "Increases and reductions" }, DIRECTION_LABEL) },
  adjustmentState: { param: "state", label: "Reversal state", options: fixed({ value: "all", label: "Active and reversed" }, { active: "Active only", reversed: "Reversed only" }) },
  grain: { param: "grain", label: "Group by", options: fixed({ value: "", label: "Automatic grouping" }, { day: "By day", week: "By week", month: "By month" }) },
};

/** The current value of a filter, as it appears in the URL ("" = default). */
export function filterValue(f: ReportFilters, key: Exclude<FilterKey, "period">): string {
  const v = {
    shop: f.shop,
    supplier: f.supplier,
    product: f.product,
    category: f.category,
    invoiceStatus: f.invoiceStatus,
    paymentStatus: f.paymentStatus,
    purchaseStatus: f.purchaseStatus,
    grnStatus: f.grnStatus,
    recordStatus: f.recordStatus,
    movementType: f.movementType,
    method: f.method,
    adjustmentType: f.adjustmentType,
    direction: f.direction,
    adjustmentState: f.adjustmentState,
    grain: f.grain,
  }[key];
  return v ?? "";
}

/**
 * "Period: 1 Dec 2026 – 23 Dec 2026", then one line per filter that is not at
 * its default ("Shop: Ruwan Stores"). Used on screen, in print and in exports.
 */
export function describeFilters(f: ReportFilters, o: EntityOptions, formatDay: (day: string) => string): string[] {
  const lines: string[] = [];
  if (f.def.filters.includes("period")) {
    const range = f.period.from === f.period.to ? formatDay(f.period.from) : `${formatDay(f.period.from)} – ${formatDay(f.period.to)}`;
    lines.push(`Period: ${f.period.preset === "custom" ? range : `${PERIOD_LABEL[f.period.preset]} (${range})`}`);
  } else {
    lines.push("Position: as of now");
  }
  for (const key of f.def.filters) {
    if (key === "period") continue;
    const field = FILTER_FIELDS[key];
    const options = field.options(o, f.def.category);
    const value = filterValue(f, key);
    if (value === options[0].value) continue;
    lines.push(`${field.label}: ${options.find((x) => x.value === value)?.label ?? value}`);
  }
  return lines;
}
