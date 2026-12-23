import { Suspense } from "react";
import { InventoryNav, InventoryNavLinks } from "@/components/inventory/inventory-nav";

/** Inventory section: shared tabs above every inventory page. */
export default function InventoryLayout({ children }: LayoutProps<"/inventory">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <div className="print:hidden">
        <Suspense fallback={<InventoryNavLinks active={null} />}>
          <InventoryNav />
        </Suspense>
      </div>
      {children}
    </div>
  );
}
