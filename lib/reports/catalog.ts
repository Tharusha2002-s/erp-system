/**
 * The report catalogue (Stage 10): 14 categories, each report with the
 * filters that actually apply to it (only those are shown and parsed).
 * Pure, so the menu, the viewer and the export share one definition.
 */

export type FilterKey =
  | "period"
  | "shop"
  | "supplier"
  | "product"
  | "category"
  | "invoiceStatus"
  | "paymentStatus"
  | "purchaseStatus"
  | "grnStatus"
  | "recordStatus"
  | "movementType"
  | "method"
  | "adjustmentType"
  | "direction"
  | "adjustmentState"
  | "grain";

export type ReportDef = {
  kind: string;
  label: string;
  description: string;
  filters: FilterKey[];
  /** Report needs a shop chosen (statements). */
  requiresShop?: boolean;
  requiresSupplier?: boolean;
  /** Shows buying prices, cost or profit: internal only. */
  internal?: boolean;
};

export type ReportCategory = { key: string; label: string; description: string; reports: ReportDef[] };

const P: FilterKey[] = ["period"];

export const REPORT_CATEGORIES: ReportCategory[] = [
  {
    key: "sales",
    label: "Sales",
    description: "Invoiced sales from completed deliveries (never collections).",
    reports: [
      { kind: "sales-trend", label: "Sales by day / week / month", description: "Valid invoices, quantity and revenue per period, with the average invoice value.", filters: [...P, "grain", "shop", "product", "category"] },
      { kind: "sales-lines", label: "Sales detail (invoice lines)", description: "Every invoice line: product, quantity, selling price and line total, with the invoice's payment position.", filters: [...P, "shop", "product", "category", "paymentStatus", "invoiceStatus"] },
      { kind: "sales-by-shop", label: "Shop-wise sales", description: "Revenue and invoices per shop, highest first.", filters: [...P, "product", "category"] },
      { kind: "sales-by-product", label: "Product-wise sales", description: "Quantity and revenue per product, best-selling first.", filters: [...P, "shop", "category"] },
      { kind: "sales-by-category", label: "Sales by category", description: "Revenue per product category.", filters: [...P, "shop"] },
      { kind: "invoices", label: "Invoice history", description: "Every invoice with its total, paid, adjusted and outstanding amounts.", filters: [...P, "shop", "paymentStatus", "invoiceStatus"] },
      { kind: "invoices-voided", label: "Cancelled (voided) invoices", description: "Voided deliveries: kept for history, never counted as sales.", filters: [...P, "shop"] },
    ],
  },
  {
    key: "purchases",
    label: "Purchases",
    description: "Purchase orders and their receipt (never payments).",
    reports: [
      { kind: "purchases-trend", label: "Purchases by day / week / month", description: "Purchases recorded per period: count, value, ordered and received quantity.", filters: [...P, "grain", "supplier"], internal: true },
      { kind: "purchase-lines", label: "Purchase detail (lines)", description: "Every purchase line: ordered, received, closed and remaining quantity, buying price and total.", filters: [...P, "supplier", "product", "category", "purchaseStatus"], internal: true },
      { kind: "purchases-by-supplier", label: "Supplier-wise purchases", description: "Purchase value, goods received and outstanding per supplier.", filters: [...P], internal: true },
      { kind: "purchases-by-product", label: "Product-wise purchases", description: "Ordered, received and pending quantity and value per product.", filters: [...P, "supplier", "category"], internal: true },
      { kind: "purchase-status", label: "Purchase status", description: "Purchases by status (ordered, partly received, received, draft, cancelled).", filters: [...P, "supplier"], internal: true },
      { kind: "purchases-outstanding", label: "Outstanding purchases", description: "Purchases not yet fully paid, with what is still owed.", filters: ["supplier"], internal: true },
    ],
  },
  {
    key: "grn",
    label: "GRN",
    description: "Goods received: accepted quantities become stock; damaged and rejected never do.",
    reports: [
      { kind: "grn-lines", label: "GRN history (lines)", description: "Every received line: ordered, delivered, accepted, damaged, rejected and short quantity.", filters: [...P, "supplier", "product", "grnStatus"], internal: true },
      { kind: "grn-by-supplier", label: "Supplier-wise GRN", description: "Received, accepted, damaged, rejected and short quantity and accepted value per supplier.", filters: [...P], internal: true },
      { kind: "grn-by-product", label: "Product-wise GRN", description: "The same totals per product.", filters: [...P, "supplier"], internal: true },
      { kind: "grn-partial", label: "Partial deliveries", description: "Ordered purchase lines still waiting for the rest of their goods.", filters: ["supplier"], internal: true },
      { kind: "grn-discrepancies", label: "Discrepancies", description: "GRN lines with damaged, rejected or short goods, and their notes.", filters: [...P, "supplier", "product"], internal: true },
      { kind: "grn-damaged", label: "Damaged and rejected goods", description: "Damaged and rejected quantities and their value at buying price.", filters: [...P, "supplier", "product"], internal: true },
    ],
  },
  {
    key: "inventory",
    label: "Inventory",
    description: "Stock now: available quantity, reorder levels and value.",
    reports: [
      { kind: "stock-current", label: "Current stock", description: "Every active product: available quantity, reorder level, status and value.", filters: ["category"], internal: true },
      { kind: "stock-low", label: "Low stock", description: "Active products at or below their reorder level, with the shortage.", filters: ["category"] },
      { kind: "stock-out", label: "Out of stock", description: "Active products with nothing available.", filters: ["category"] },
      { kind: "stock-valuation", label: "Inventory valuation", description: "Value at buying cost per product (Σ remaining × each batch's buying price).", filters: ["category", "supplier"], internal: true },
    ],
  },
  {
    key: "batches",
    label: "Batches",
    description: "Every batch separately, never merged or averaged.",
    reports: [{ kind: "batch-stock", label: "Batch-wise stock and value", description: "Each batch holding stock: supplier, purchase, GRNs, quantities, buying price and value.", filters: ["supplier", "category", "product"], internal: true }],
  },
  {
    key: "movements",
    label: "Stock movements",
    description: "The stock ledger: every increase and decrease.",
    reports: [{ kind: "movements", label: "Stock movements", description: "Every movement with quantity in / out, before and after, reference and reason.", filters: [...P, "movementType", "product"] }],
  },
  {
    key: "shops",
    label: "Shops",
    description: "Shop performance and accounts.",
    reports: [
      { kind: "shop-performance", label: "Shop performance", description: "Invoices, sales and payments in the period, adjustments, outstanding now; top shops first.", filters: [...P] },
      { kind: "shop-statement", label: "Shop account statement", description: "Invoices, payments and balance adjustments with a running balance.", filters: [...P, "shop"], requiresShop: true },
    ],
  },
  {
    key: "suppliers",
    label: "Suppliers",
    description: "Supplier performance and accounts.",
    reports: [
      { kind: "supplier-performance", label: "Supplier performance", description: "Purchases, goods received and payments in the period, outstanding now.", filters: [...P], internal: true },
      { kind: "supplier-statement", label: "Supplier account statement", description: "Opening balance, purchases, payments and supplier credits with a running balance.", filters: [...P, "supplier"], requiresSupplier: true, internal: true },
    ],
  },
  {
    key: "payments",
    label: "Payments",
    description: "Money received from shops and paid to suppliers.",
    reports: [
      { kind: "shop-payments", label: "Shop payments", description: "Payments received; voided payments are listed but not counted.", filters: [...P, "shop", "method", "recordStatus"] },
      { kind: "supplier-payments", label: "Supplier payments", description: "Payments made; voided payments are listed but not counted.", filters: [...P, "supplier", "method", "recordStatus"], internal: true },
    ],
  },
  {
    key: "outstanding",
    label: "Outstanding balances",
    description: "Receivables and payables now.",
    reports: [
      { kind: "receivables", label: "Shop outstanding", description: "Invoices − payments + increases − reductions per shop, with unpaid and part-paid invoice counts.", filters: ["shop"] },
      { kind: "payables", label: "Supplier outstanding", description: "Opening balance + purchases − payments − credits per supplier.", filters: ["supplier"], internal: true },
    ],
  },
  {
    key: "adjustments",
    label: "Balance adjustments",
    description: "Manual shop balance increases and reductions (never cash).",
    reports: [{ kind: "adjustments", label: "Balance adjustments", description: "Every adjustment with balance before and after, reason, user and reversal status.", filters: [...P, "shop", "adjustmentType", "direction", "adjustmentState"] }],
  },
  {
    key: "expenses",
    label: "Expenses",
    description: "Operating expenses.",
    reports: [
      { kind: "expenses", label: "Expense history", description: "Every expense; voided ones are listed but not counted.", filters: [...P, "category", "method", "recordStatus"], internal: true },
      { kind: "expenses-trend", label: "Expenses by day / month", description: "Expenses per period.", filters: [...P, "grain", "category"], internal: true },
      { kind: "expenses-by-category", label: "Category-wise expenses", description: "Total per expense category.", filters: [...P], internal: true },
    ],
  },
  {
    key: "cashbook",
    label: "Cashbook",
    description: "Real money movements only.",
    reports: [{ kind: "cashbook", label: "Cashbook", description: "Money in and out with a running balance; reversed entries are shown but excluded from active totals.", filters: [...P, "method"], internal: true }],
  },
  {
    key: "profit",
    label: "Profit",
    description: "Batch-based profit: each delivered line at its own batch buying price.",
    reports: [
      { kind: "profit-loss", label: "Profit and loss", description: "Sales, cost of goods, gross profit, discounts, bad debts, expenses and net profit.", filters: [...P], internal: true },
      { kind: "profit-trend", label: "Profit by day / week / month", description: "Revenue, COGS, gross profit and net profit per period.", filters: [...P, "grain"], internal: true },
      { kind: "profit-by-product", label: "Product-wise profit", description: "Revenue, cost and gross profit per product.", filters: [...P, "shop", "category"], internal: true },
      { kind: "profit-by-shop", label: "Shop-wise profit", description: "Revenue, cost and gross profit per shop.", filters: [...P, "product", "category"], internal: true },
      { kind: "profit-by-batch", label: "Batch-wise profit", description: "Every batch sold from: its buying price, quantity sold, revenue, cost and profit.", filters: [...P, "product", "supplier"], internal: true },
    ],
  },
];

export const ALL_REPORTS: (ReportDef & { category: string })[] = REPORT_CATEGORIES.flatMap((c) => c.reports.map((r) => ({ ...r, category: c.key })));

export function reportDef(kind: string) {
  return ALL_REPORTS.find((r) => r.kind === kind) ?? null;
}

export const DEFAULT_REPORT = "sales-trend";
