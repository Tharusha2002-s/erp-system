import {
  BarChart3,
  Boxes,
  ClipboardCheck,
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
      "Purchase lines with buying and recommended selling prices",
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
