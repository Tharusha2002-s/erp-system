import {
  BarChart3,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  FileText,
  LayoutDashboard,
  type LucideIcon,
  Package,
  Receipt,
  Settings,
  ShoppingCart,
  Store,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { ALL_REPORTS } from "@/lib/reports/catalog";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  description: string;
  /** Upcoming capabilities from the SRS, shown on the placeholder page. */
  planned: string[];
};

export const NAV_ITEMS: NavItem[] = [
  {
    href: "/dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    description: "Today's business at a glance.",
    planned: [
      "Today's sales, collections, purchases and expenses",
      "Shop receivables and supplier payables",
      "Current inventory value and company gross profit",
      "Low-stock alerts",
    ],
  },
  {
    href: "/products",
    label: "Products",
    icon: Package,
    description: "Products and categories with English and Sinhala names.",
    planned: [
      "English and Sinhala product names, SKU, unit and category",
      "Product photos stored in Cloudinary",
      "Minimum-stock thresholds",
      "Search by English or Sinhala name",
    ],
  },
  {
    href: "/suppliers",
    label: "Suppliers",
    icon: Users,
    description: "Supplier contacts, purchase history and balances.",
    planned: ["Supplier records and contacts", "Purchase history", "Outstanding payables"],
  },
  {
    href: "/shops",
    label: "Shops",
    icon: Store,
    description: "Retail shops, deliveries and outstanding balances.",
    planned: ["Shop records and contacts", "Delivery and invoice history", "Shop account and balance"],
  },
  {
    href: "/purchases",
    label: "Purchases",
    icon: ShoppingCart,
    description: "Supplier purchases. Every line creates its own stock batch.",
    planned: [
      "Purchase lines with buying and shop retail prices",
      "One separate batch per purchase line",
      "Unpaid, partial or full supplier payment",
    ],
  },
  {
    href: "/grn",
    label: "GRN",
    icon: ClipboardCheck,
    description: "Goods Received Notes for incoming stock.",
    planned: [
      "Accepted, rejected, damaged and short quantities",
      "Accepted quantities posted to batches",
      "Print and PDF download",
    ],
  },
  {
    href: "/inventory",
    label: "Inventory",
    icon: Boxes,
    description: "Batch-level stock, movements and adjustments.",
    planned: [
      "Remaining quantity per batch",
      "Stock movement history",
      "Adjustments with mandatory reasons",
      "Inventory valuation",
    ],
  },
  {
    href: "/orders",
    label: "Orders",
    icon: ClipboardList,
    description: "Shop orders collected on a visit, delivered on a later one (T132).",
    planned: ["Collect an order without taking stock or money", "Print an order confirmation", "Deliver it with the actual quantities and payment"],
  },
  {
    href: "/deliveries",
    label: "Deliveries",
    icon: Truck,
    description: "Deliveries to shops with manual batch selection.",
    planned: [
      "Exact batch selection per line",
      "Distributor and shop retail prices",
      "Full, partial or zero payment at delivery",
    ],
  },
  {
    href: "/invoices",
    label: "Invoices",
    icon: FileText,
    description: "Shop-facing invoices and receipts.",
    planned: [
      "Sinhala product names by default",
      "Estimated shop margin",
      "Print, PDF download and share",
    ],
  },
  {
    href: "/payments",
    label: "Payments",
    icon: Wallet,
    description: "Shop collections and supplier settlements.",
    planned: [
      "Allocate collections to invoices",
      "Allocate supplier payments to purchases",
      "Cashbook entries without duplicates",
    ],
  },
  {
    href: "/expenses",
    label: "Expenses",
    icon: Receipt,
    description: "Operating expenses and cashbook.",
    planned: ["Expense categories", "Expense records with payee and method", "Cashbook money in and out"],
  },
  {
    href: "/reports",
    label: "Reports",
    icon: BarChart3,
    description: "Sales, profit, stock and balance reports.",
    planned: [
      "Daily, monthly, yearly and custom periods",
      "Sales, profit, receivables, payables and cashbook reports",
      "PDF and Excel export",
    ],
  },
  {
    href: "/settings",
    label: "Settings",
    icon: Settings,
    description: "Business profile and system preferences.",
    planned: ["Business details for invoices", "Invoice numbering", "Units and categories"],
  },
];

export function getNavItem(href: string): NavItem {
  const item = NAV_ITEMS.find((entry) => entry.href === href);
  if (!item) throw new Error(`Unknown navigation item: ${href}`);
  return item;
}

// ============================================================ sidebar menu ===

/** A page in the sidebar. Every href is an existing route; nothing here creates pages. */
export type NavChild = {
  href: string;
  label: string;
  /** Other path prefixes that belong to this entry (e.g. a record's page under another module). */
  also?: string[];
  /** Highlight on this exact path only (an overview whose sub-pages have entries of their own). */
  exact?: boolean;
  /** /reports/view links: the report categories this entry stands for. */
  reportCategories?: string[];
};

/** A top-level entry: a single page (href) or a group that opens to its pages (children). */
export type NavEntry = { key: string; label: string; icon: LucideIcon; href?: string; children?: NavChild[] };

/**
 * The sidebar, grouped by how the owner works. Each page appears once; the
 * module tabs (Payments, Inventory) and the report viewer keep the finer
 * choices. One owner account sees every page (no roles exist), so nothing is
 * filtered by permission.
 */
export const NAV_TREE: NavEntry[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard, href: "/dashboard" },
  {
    key: "products",
    label: "Products",
    icon: Package,
    children: [
      { href: "/products", label: "All products" },
      { href: "/products/new", label: "Add product" },
      { href: "/products/categories", label: "Categories" },
    ],
  },
  {
    key: "inventory",
    label: "Inventory",
    icon: Boxes,
    children: [
      { href: "/inventory", label: "Stock overview", exact: true },
      { href: "/inventory/batches", label: "Batches" },
      { href: "/inventory/movements", label: "Stock movements" },
      { href: "/inventory/adjustments", label: "Stock adjustments" },
      { href: "/inventory/low-stock", label: "Low stock" },
    ],
  },
  {
    key: "purchasing",
    label: "Purchasing",
    icon: ShoppingCart,
    children: [
      { href: "/purchases", label: "Purchases" },
      { href: "/purchases/new", label: "New purchase" },
      { href: "/grn", label: "Goods received (GRN)" },
      { href: "/suppliers", label: "Suppliers" },
      { href: "/payments/payables", label: "Supplier balances", also: ["/payments/suppliers"] },
    ],
  },
  {
    key: "sales",
    label: "Sales",
    icon: Truck,
    children: [
      { href: "/orders/new", label: "Collect order" },
      { href: "/orders", label: "Pending orders" },
      { href: "/deliveries/new", label: "New delivery" },
      { href: "/deliveries", label: "Deliveries" },
      { href: "/invoices", label: "Invoices" },
    ],
  },
  {
    key: "shops",
    label: "Shops",
    icon: Store,
    children: [
      { href: "/shops", label: "All shops" },
      { href: "/shops/new", label: "Add shop" },
      { href: "/payments/receivables", label: "Outstanding balances", also: ["/payments/shops"] },
    ],
  },
  {
    key: "payments",
    label: "Payments",
    icon: Wallet,
    children: [
      { href: "/payments", label: "Payments overview", exact: true },
      { href: "/payments/received", label: "Shop payments", also: ["/payments/collect"] },
      { href: "/payments/supplier-payments", label: "Supplier payments", also: ["/payments/pay-supplier"] },
      { href: "/payments/adjustments", label: "Balance adjustments" },
      { href: "/payments/business-balance", label: "Business balance" },
    ],
  },
  {
    key: "expenses",
    label: "Expenses",
    icon: Receipt,
    children: [
      { href: "/expenses", label: "All expenses" },
      { href: "/expenses/new", label: "Add expense" },
      { href: "/expenses/categories", label: "Expense categories" },
    ],
  },
  {
    key: "reports",
    label: "Reports",
    icon: BarChart3,
    children: [
      { href: "/reports", label: "Reports overview", exact: true },
      { href: "/reports/view?report=sales-trend", label: "Sales reports", reportCategories: ["sales"] },
      { href: "/reports/view?report=purchases-trend", label: "Purchase reports", reportCategories: ["purchases", "grn"] },
      { href: "/reports/view?report=profit-loss", label: "Profit & loss", reportCategories: ["profit"] },
      { href: "/reports/view?report=stock-current", label: "Inventory reports", reportCategories: ["inventory", "batches", "movements"] },
    ],
  },
  { key: "settings", label: "Settings", icon: Settings, href: "/settings" },
];

const REPORT_CATEGORY = new Map(ALL_REPORTS.map((r) => [r.kind as string, r.category]));
const pathOf = (href: string) => href.split("?")[0];

/** How well `pathname` matches an entry: 0 = not at all; a longer matching path wins. */
function matchScore(pathname: string, path: string, exact = false): number {
  if (pathname === path) return path.length + 1;
  return !exact && pathname.startsWith(`${path}/`) ? path.length : 0;
}

/**
 * The sidebar entry for a page: its group and, when one fits, its own link.
 * The most specific path wins (/payments/receivables belongs to Shops, not to
 * the Payments overview); a report opens under its category's link. A page
 * with no link of its own (e.g. a less common report) still lights its group.
 */
export function activeNav(pathname: string, report?: string | null): { entry: string | null; child: string | null } {
  const category = report ? REPORT_CATEGORY.get(report) : undefined;
  let best = { entry: null as string | null, child: null as string | null, score: 0 };
  for (const entry of NAV_TREE) {
    if (entry.href) {
      const score = matchScore(pathname, entry.href);
      if (score > best.score) best = { entry: entry.key, child: null, score };
      continue;
    }
    for (const child of entry.children ?? []) {
      let score = 0;
      if (child.reportCategories) score = pathname === pathOf(child.href) && category && child.reportCategories.includes(category) ? 10_000 : 0;
      else for (const path of [pathOf(child.href), ...(child.also ?? [])]) score = Math.max(score, matchScore(pathname, path, child.exact && path === pathOf(child.href)));
      if (score > best.score) best = { entry: entry.key, child: child.href, score };
    }
  }
  if (best.entry) return { entry: best.entry, child: best.child };
  // No link of its own: light the group whose pages it sits under.
  for (const entry of NAV_TREE) {
    const paths = (entry.children ?? []).flatMap((c) => [pathOf(c.href), ...(c.also ?? [])]);
    if (paths.some((p) => matchScore(pathname, p) > 0)) return { entry: entry.key, child: null };
  }
  return { entry: null, child: null };
}
