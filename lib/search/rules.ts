import { ALL_REPORTS, REPORT_CATEGORIES } from "@/lib/reports/catalog";
import { NAV_TREE } from "@/lib/navigation";

/**
 * Global search (T128): the pure parts shared by the header search box and
 * the server query. Pages and reports are matched here, in the browser, from
 * the app's own menu; records (products, shops, invoices...) are matched on
 * the server by lib/search/queries.ts, behind the session check.
 */

/** Longest query accepted; anything longer is cut (no record number or name is this long). */
export const SEARCH_MAX_LENGTH = 100;
/** Records are searched from this many characters (one letter would match nearly everything). */
export const RECORD_MIN_LENGTH = 2;
/** Results shown per group. */
export const GROUP_LIMIT = 5;
/** Recent searches kept on this device (localStorage; a display convenience, not business data). */
export const RECENT_KEY = "erp-recent-searches";
export const RECENT_LIMIT = 6;

export type SearchTone = "good" | "warning" | "critical" | "neutral" | "void";
export type SearchStatus = { label: string; tone: SearchTone };

export type SearchItem = {
  /** Unique within the whole result list (group + id). */
  key: string;
  title: string;
  subtitle?: string;
  /** Record number or code, shown beside the title. */
  reference?: string;
  status?: SearchStatus;
  href: string;
};

export type SearchGroupKey =
  | "pages"
  | "products"
  | "categories"
  | "shops"
  | "suppliers"
  | "invoices"
  | "orders"
  | "purchases"
  | "grns"
  | "batches"
  | "payments"
  | "adjustments"
  | "expenses"
  | "reports";

export type SearchGroup = {
  key: SearchGroupKey;
  label: string;
  items: SearchItem[];
  /** The module's own list, filtered by the same words: "View all". */
  allHref?: string;
};

/** Display order of the groups (pages first, reports last). */
export const GROUP_ORDER: SearchGroupKey[] = [
  "pages",
  "products",
  "categories",
  "shops",
  "suppliers",
  "invoices",
  "orders",
  "purchases",
  "grns",
  "batches",
  "payments",
  "adjustments",
  "expenses",
  "reports",
];

export const GROUP_LABEL: Record<SearchGroupKey, string> = {
  pages: "Pages",
  products: "Products",
  categories: "Categories",
  shops: "Shops",
  suppliers: "Suppliers",
  invoices: "Invoices",
  orders: "Orders",
  purchases: "Purchases",
  grns: "Goods received (GRN)",
  batches: "Stock batches",
  payments: "Payments",
  adjustments: "Adjustments",
  expenses: "Expenses",
  reports: "Reports",
};

/** Trims, joins runs of spaces, keeps Sinhala comparable (NFC) and caps the length. Anything else becomes "". */
export function normalizeQuery(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, SEARCH_MAX_LENGTH);
}

/**
 * The query as literal text inside a LIKE / ILIKE pattern: Prisma's `contains`
 * passes % and _ through as wildcards (so "%" would match every row), so they
 * and the escape character itself are escaped (PostgreSQL's default escape is \).
 */
export function escapeLike(query: string): string {
  return query.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** The digits of a phone-like query ("077 123-4567"), so a number matches however it was typed or stored. */
export function phoneDigits(query: string): string | null {
  if (!/^[0-9+()\-\s]+$/.test(query)) return null;
  const digits = query.replace(/\D/g, "");
  return digits.length >= 3 ? digits : null;
}

const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase("en");

/**
 * How well `text` matches `query`: 4 exact, 3 starts with it, 2 a word starts
 * with it, 1 contains it, 0 not at all. Case does not matter.
 */
export function matchRank(text: string | null | undefined, query: string): number {
  if (!text || !query) return 0;
  const t = fold(text);
  const q = fold(query);
  if (t === q) return 4;
  if (t.startsWith(q)) return 3;
  const at = t.indexOf(q);
  if (at < 0) return 0;
  return /[\s\-_/.,()#]/.test(t[at - 1] ?? "") ? 2 : 1;
}

export function bestRank(fields: (string | null | undefined)[], query: string): number {
  return Math.max(0, ...fields.map((field) => matchRank(field, query)));
}

/** Best matches first; ties keep the order they came in (e.g. newest first). */
export function rankBy<T>(rows: T[], fields: (row: T) => (string | null | undefined)[], query: string, limit = GROUP_LIMIT): T[] {
  return rows
    .map((row, index) => ({ row, index, rank: bestRank(fields(row), query) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .slice(0, limit)
    .map(({ row }) => row);
}

/** Splits `text` into plain and matching parts, for highlighting every match of `query` (any case). */
export function matchParts(text: string, query: string): { text: string; match: boolean }[] {
  const source = text.normalize("NFC");
  const q = query.normalize("NFC").trim();
  if (!q) return [{ text: source, match: false }];
  const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const parts: { text: string; match: boolean }[] = [];
  let last = 0;
  for (const found of source.matchAll(pattern)) {
    const start = found.index ?? 0;
    if (start > last) parts.push({ text: source.slice(last, start), match: false });
    parts.push({ text: found[0], match: true });
    last = start + found[0].length;
  }
  if (last < source.length) parts.push({ text: source.slice(last), match: false });
  return parts.length ? parts : [{ text: source, match: false }];
}

// ------------------------------------------------------------- pages ---

export type SearchPage = {
  href: string;
  title: string;
  /** Where it sits in the menu (e.g. "Purchasing"). */
  section: string;
  /** Other words the owner may type for it. */
  keywords: string[];
};

/** Other names for menu pages, so "stock", "items" or "bills" still find them. */
const KEYWORDS: Record<string, string[]> = {
  "/dashboard": ["home", "overview", "summary", "kpi"],
  "/products": ["items", "goods", "product list", "sku", "barcode"],
  "/products/new": ["create product", "new product"],
  "/products/categories": ["product categories", "groups"],
  "/inventory": ["stock", "inventory", "stock levels"],
  "/inventory/batches": ["stock batches", "lots"],
  "/inventory/movements": ["stock ledger", "history"],
  "/inventory/adjustments": ["damage", "expired", "stock correction"],
  "/inventory/low-stock": ["reorder", "out of stock", "minimum stock"],
  "/purchases": ["purchasing", "buy", "supplier orders", "purchase orders"],
  "/purchases/new": ["create purchase", "buy stock", "purchasing"],
  "/grn": ["grn", "receive goods", "goods received", "receiving"],
  "/suppliers": ["vendors", "purchasing"],
  "/payments/payables": ["payables", "supplier outstanding", "owed to suppliers"],
  "/deliveries": ["sales", "deliveries", "delivery history", "delivered"],
  "/orders/new": ["new order", "take order", "shop order", "new sale", "new delivery", "first visit"],
  "/orders": ["orders", "pending orders", "awaiting delivery", "complete delivery", "order confirmation"],
  "/invoices": ["bills", "sales invoices", "shop invoices"],
  "/shops": ["customers", "outlets"],
  "/shops/new": ["new customer", "create shop"],
  "/payments/receivables": ["receivables", "outstanding", "credit", "shop balances", "debtors"],
  "/payments": ["payments", "money"],
  "/payments/received": ["collections", "receipts", "shop payments", "received"],
  "/payments/supplier-payments": ["vouchers", "paid suppliers"],
  "/payments/adjustments": ["balance adjustments", "discount", "write off"],
  "/payments/business-balance": ["business net balance", "opening balance", "balance management", "sales revenue allocation", "add balance", "cash", "money"],
  "/expenses": ["spending", "costs", "bills paid"],
  "/expenses/new": ["new expense", "record expense"],
  "/expenses/categories": ["expense types"],
  "/reports": ["analytics", "reports"],
  "/settings": ["business profile", "invoice settings", "numbering", "printer", "receipt", "configuration"],
};

/** Pages reached from a button rather than the menu. */
const EXTRA_PAGES: SearchPage[] = [
  { href: "/payments/collect", title: "Collect payment", section: "Payments", keywords: ["receive payment", "shop payment", "collection"] },
  { href: "/payments/pay-supplier", title: "Pay supplier", section: "Payments", keywords: ["supplier payment", "settle supplier"] },
  { href: "/grn/new", title: "Receive goods (new GRN)", section: "Purchasing", keywords: ["grn", "receive stock"] },
  { href: "/inventory/adjustments/new", title: "New stock adjustment", section: "Inventory", keywords: ["damage", "expired", "correct stock"] },
  { href: "/payments/adjustments/new", title: "New balance adjustment", section: "Payments", keywords: ["discount", "write off", "shop balance"] },
  { href: "/suppliers/new", title: "Add supplier", section: "Purchasing", keywords: ["new supplier", "vendor"] },
  { href: "/inventory/reports", title: "Inventory reports", section: "Inventory", keywords: ["stock report", "valuation"] },
  { href: "/account", title: "Account and password", section: "Account", keywords: ["change password", "profile", "login"] },
];

/** Every page the menu offers (each once), plus the pages behind buttons. */
export const SEARCH_PAGES: SearchPage[] = (() => {
  const pages: SearchPage[] = [];
  const seen = new Set<string>();
  const add = (page: SearchPage) => {
    if (seen.has(page.href) || page.href.includes("?")) return; // report links are searched as reports
    seen.add(page.href);
    pages.push(page);
  };
  for (const entry of NAV_TREE) {
    if (entry.href) add({ href: entry.href, title: entry.label, section: entry.label, keywords: KEYWORDS[entry.href] ?? [] });
    for (const child of entry.children ?? []) {
      add({ href: child.href, title: child.label, section: entry.label, keywords: KEYWORDS[child.href] ?? [] });
    }
  }
  EXTRA_PAGES.forEach(add);
  return pages;
})();

const CATEGORY_LABEL = new Map(REPORT_CATEGORIES.map((c) => [c.key, c.label]));

/** Pages whose title, menu section or other names match, best first. */
export function searchPages(query: string, limit = 6): SearchItem[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  // A match in the page's own title beats one in its section or other names.
  const score = (page: SearchPage) => matchRank(page.title, q) * 10 + bestRank([page.section, ...page.keywords], q);
  return SEARCH_PAGES.map((page, index) => ({ page, index, score: score(page) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map(({ page }) => ({ key: `page:${page.href}`, title: page.title, subtitle: page.section === page.title ? undefined : page.section, href: page.href }));
}

/** Reports whose name, description or category match, best first. */
export function searchReports(query: string, limit = GROUP_LIMIT): SearchItem[] {
  const q = normalizeQuery(query);
  if (q.length < RECORD_MIN_LENGTH) return [];
  const fields = (r: (typeof ALL_REPORTS)[number]) => [r.label, CATEGORY_LABEL.get(r.category), r.description];
  return rankBy(
    ALL_REPORTS.filter((r) => bestRank(fields(r), q) > 0),
    fields,
    q,
    limit,
  ).map((r) => ({ key: `report:${r.kind}`, title: r.label, subtitle: `${CATEGORY_LABEL.get(r.category) ?? "Reports"} report`, href: `/reports/view?report=${r.kind}` }));
}

// ----------------------------------------------------- recent searches ---

/** Puts `query` first in the recent list (no duplicates, any case), keeping the newest few. */
export function addRecent(list: readonly string[], query: string): string[] {
  const q = normalizeQuery(query);
  if (!q) return [...list];
  return [q, ...list.filter((item) => fold(item) !== fold(q))].slice(0, RECENT_LIMIT);
}

/** Reads a stored recent list, ignoring anything that is not a list of strings. */
export function parseRecent(raw: string | null): string[] {
  try {
    const value: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "").map(normalizeQuery).slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

/** The groups in display order, empty ones dropped. */
export function orderGroups(groups: SearchGroup[]): SearchGroup[] {
  return GROUP_ORDER.flatMap((key) => groups.filter((g) => g.key === key && g.items.length > 0));
}
