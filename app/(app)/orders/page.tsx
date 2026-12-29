import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardList, Plus } from "lucide-react";
import { cn } from "cn";
import { ClearFilters, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { OrderStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatCount, formatMoney } from "@/lib/format";
import { PAGE_SIZE, listHref } from "@/lib/list-params";
import { listOrders, parseOrderListParams } from "@/lib/orders/queries";

export const metadata: Metadata = { title: "Orders" };

const TABS = [
  { value: "open", label: "Pending delivery" },
  { value: "DELIVERED", label: "Delivered" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "all", label: "All" },
] as const;

/**
 * Shop orders (T132): collected on a first visit, delivered on a later one.
 * Pending orders are not sales and are never owed money.
 */
export default function OrdersPage({ searchParams }: PageProps<"/orders">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Orders collected from shops, waiting to be delivered. An order is not a sale: stock, the invoice and any payment are recorded when it is delivered."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/orders/new">
              <Plus aria-hidden />
              Collect order
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/orders">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseOrderListParams(raw);
  const [{ rows, total, pageCount, open }, { currency }] = await Promise.all([listOrders(params), getBusinessContext()]);
  const money = (value: string) => formatMoney(value, currency);
  return (
    <>
      <dl className="grid gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-3" data-testid="orders-summary">
        <div>
          <dt className="text-xs text-muted-foreground">Waiting to be delivered</dt>
          <dd className="text-lg font-semibold" data-testid="orders-open-count">
            {formatCount(open.count)} order{open.count === 1 ? "" : "s"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Expected value</dt>
          <dd className="text-lg font-semibold tabular-nums" data-testid="orders-open-value">
            {money(open.value)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Shops waiting</dt>
          <dd className="text-lg font-semibold">{formatCount(open.shops)}</dd>
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-3">Not part of what shops owe: that changes only when an order is delivered.</p>
      </dl>
      <nav aria-label="Order status" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="flex min-w-max gap-1 border-b">
          {TABS.map((tab) => (
            <Link
              key={tab.value}
              href={listHref("/orders", raw, { status: tab.value === "open" ? null : tab.value, page: null })}
              aria-current={params.status === tab.value ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
                params.status === tab.value ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
            </Link>
          ))}
        </div>
      </nav>
      <ListCard
        toolbar={
          <>
            <SearchInput label="Search orders" placeholder="Order number or shop" />
            <ClearFilters params={["q", "shop"]} />
          </>
        }
      >
        {rows.length === 0 ? (
          <ListEmpty filtered={Boolean(params.q || params.shop)} icon={ClipboardList} noun="orders" createHint="Collect an order on a shop visit; deliver it on the next." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Order</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Shop</TableHead>
                  <TableHead className="text-right">Products</TableHead>
                  <TableHead className="text-right">Expected total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((o) => (
                  <TableRow key={o.id} data-testid="order-row">
                    <TableCell className="pl-4">
                      <Link href={`/orders/${o.id}`} className="font-medium hover:underline">
                        {o.number}
                      </Link>
                      {o.deliveries > 0 && <span className="block text-xs text-muted-foreground">{o.deliveries} deliver{o.deliveries === 1 ? "y" : "ies"}</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatCalendarDate(o.date)}</TableCell>
                    <TableCell>
                      <Link href={`/shops/${o.shopId}`} className="hover:underline">
                        {o.shop}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{o.products}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(o.expectedTotal)}</TableCell>
                    <TableCell>
                      <OrderStatusBadge status={o.status} />
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      {(o.status === "PENDING" || o.status === "PARTIALLY_DELIVERED") && (
                        <Link href={`/deliveries/new?order=${o.id}`} className="text-sm font-medium whitespace-nowrap underline underline-offset-2">
                          Deliver
                        </Link>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pagination pathname="/orders" searchParams={raw} page={params.page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="orders" />
      </ListCard>
    </>
  );
}
