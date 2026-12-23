"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

const ITEMS = [
  { key: "overview", href: "/inventory", label: "Overview" },
  { key: "batches", href: "/inventory/batches", label: "Batches" },
  { key: "movements", href: "/inventory/movements", label: "Movements" },
  { key: "adjustments", href: "/inventory/adjustments", label: "Adjustments" },
  { key: "low-stock", href: "/inventory/low-stock", label: "Low stock" },
  { key: "reports", href: "/inventory/reports", label: "Reports" },
] as const;

function activeKey(pathname: string): string {
  const match = ITEMS.find((item) => item.key !== "overview" && (pathname === item.href || pathname.startsWith(`${item.href}/`)));
  return match?.key ?? "overview";
}

/** Tabs between the inventory pages (scrolls sideways on phones). */
export function InventoryNavLinks({ active }: { active: string | null }) {
  return (
    <nav aria-label="Inventory sections" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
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

export function InventoryNav() {
  return <InventoryNavLinks active={activeKey(usePathname())} />;
}
