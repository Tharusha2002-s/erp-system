"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

const ITEMS = [
  { key: "overview", href: "/payments", label: "Overview" },
  { key: "receivables", href: "/payments/receivables", label: "Shop balances" },
  { key: "received", href: "/payments/received", label: "Shop payments" },
  { key: "adjustments", href: "/payments/adjustments", label: "Balance adjustments" },
  { key: "payables", href: "/payments/payables", label: "Supplier balances" },
  { key: "supplier-payments", href: "/payments/supplier-payments", label: "Supplier payments" },
  { key: "cashbook", href: "/payments/cashbook", label: "Cashbook" },
  { key: "business-balance", href: "/payments/business-balance", label: "Business balance" },
] as const;

const ALIASES: Record<string, string> = { "/payments/shops": "receivables", "/payments/collect": "received", "/payments/suppliers": "payables", "/payments/pay-supplier": "supplier-payments" };

function activeKey(pathname: string): string {
  for (const [prefix, key] of Object.entries(ALIASES)) if (pathname.startsWith(prefix)) return key;
  const match = ITEMS.find((item) => item.key !== "overview" && (pathname === item.href || pathname.startsWith(`${item.href}/`)));
  return match?.key ?? "overview";
}

/** Tabs between the finance pages (scrolls sideways on phones). */
export function FinanceNavLinks({ active }: { active: string | null }) {
  return (
    <nav aria-label="Finance sections" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <div className="flex min-w-max gap-1 border-b">
        {ITEMS.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            aria-current={item.key === active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
              item.key === active ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

export function FinanceNav() {
  return <FinanceNavLinks active={activeKey(usePathname())} />;
}
