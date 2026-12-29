"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { fetchShopOpenOrders } from "@/lib/orders/actions";
import { ORDER_STATUS_LABEL } from "@/lib/orders/rules";
import { formatCalendarDate, formatMoney, formatQuantity } from "@/lib/format";

type OpenOrder = Awaited<ReturnType<typeof fetchShopOpenOrders>>[number];

/**
 * The chosen shop's orders still to deliver (T132), each with "Deliver this
 * order". Shown on a new delivery so the second visit starts from the order.
 * Orders are not owed money: they never count in the shop's outstanding.
 */
export function ShopPendingOrders({ shopId, currency }: { shopId: string; currency: string }) {
  const [orders, setOrders] = useState<{ shopId: string; list: OpenOrder[] } | null>(null);
  useEffect(() => {
    let live = true;
    fetchShopOpenOrders(shopId)
      .then((list) => live && setOrders({ shopId, list }))
      .catch(() => live && setOrders({ shopId, list: [] }));
    return () => {
      live = false;
    };
  }, [shopId]);
  const list = orders?.shopId === shopId ? orders.list : [];
  if (list.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-foreground/30 bg-muted/30 p-3" data-testid="shop-pending-orders">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <ClipboardList className="size-4" aria-hidden />
        {list.length === 1 ? "This shop has an order waiting to be delivered" : `This shop has ${list.length} orders waiting to be delivered`}
      </p>
      <ul className="flex flex-col gap-2">
        {list.map((o) => (
          <li key={o.id} className="flex flex-col gap-1 rounded-md border bg-card px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between" data-testid="shop-pending-order">
            <span className="min-w-0">
              <span className="font-medium">{o.number}</span>
              <span className="text-muted-foreground">
                {" "}
                · {formatCalendarDate(o.date)} · {ORDER_STATUS_LABEL[o.status]} · expected {formatMoney(o.expectedTotal, currency)}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{o.items.map((i) => `${i.name} ${formatQuantity(i.quantity)} ${i.unit}`).join(" · ")}</span>
            </span>
            <Link href={`/deliveries/new?order=${o.id}`} className="shrink-0 font-medium underline underline-offset-2">
              Deliver this order
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
