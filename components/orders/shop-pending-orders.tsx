"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { fetchShopPendingOrders } from "@/lib/deliveries/actions";
import { formatCalendarDate, formatMoney } from "@/lib/format";

type PendingOrder = Awaited<ReturnType<typeof fetchShopPendingOrders>>[number];

/**
 * The chosen shop's orders already waiting for delivery (T134), shown while
 * collecting a new order so the same order isn't collected twice. They are
 * not in the shop's outstanding balance until they are delivered.
 */
export function ShopPendingOrders({ shopId, currency }: { shopId: string; currency: string }) {
  const [orders, setOrders] = useState<{ shopId: string; list: PendingOrder[] } | null>(null);
  useEffect(() => {
    let live = true;
    fetchShopPendingOrders(shopId)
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
        {list.length === 1 ? "This shop already has an order waiting for delivery" : `This shop already has ${list.length} orders waiting for delivery`}
      </p>
      <ul className="flex flex-col gap-2">
        {list.map((o) => (
          <li key={o.id} className="flex flex-col gap-1 rounded-md border bg-card px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between" data-testid="shop-pending-order">
            <span className="min-w-0">
              <span className="font-medium">{o.number}</span>
              <span className="text-muted-foreground">
                {" "}
                · {formatCalendarDate(o.date)} · {o.products} product{o.products === 1 ? "" : "s"} · {formatMoney(o.total, currency)}
              </span>
            </span>
            <Link href={`/deliveries/${o.id}/edit`} className="shrink-0 font-medium underline underline-offset-2">
              Open to change or deliver
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
