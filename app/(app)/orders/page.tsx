import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, ClipboardList, PencilLine, Plus, Truck } from "lucide-react";
import { cn } from "cn";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatCount, formatMoney, formatQuantity } from "@/lib/format";
import { PAGE_SIZE, listHref } from "@/lib/list-params";
import { listOrders, parseOrderListParams, pendingOrdersSummary } from "@/lib/orders/queries";
import { ORDER_PAYMENT_LABEL } from "@/lib/orders/rules";

export const metadata: Metadata = { title: "Pending orders" };

const TABS = [
  { value: "pending", label: "Pending delivery" },
  { value: "delivered", label: "Delivered" },
  { value: "cancelled", label: "Cancelled" },
  { value: "all", label: "All" },
] as const;

/**
 * Orders (T134): collected from shops (already sales: stock, revenue and
 * profit from the order date), waiting to be delivered. Delivering one adds it
 * to the shop's outstanding balance and records the money received.
 */
export default function OrdersPage({ searchParams }: PageProps<"/orders">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Orders collected from shops and waiting for delivery. Their stock is reserved; an order becomes a sale (revenue, profit, the shop's balance) when its delivery is completed."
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
  const [{ rows, total, pageCount, page }, open, { currency }] = await Promise.all([listOrders(params), pendingOrdersSummary(), getBusinessContext()]);
  const money = (value: string) => formatMoney(value, currency);
  const filtered = Boolean(params.q || params.payment || params.from || params.to);
  return (
    <>
      <dl className="grid gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-4" data-testid="orders-summary">
        <div>
          <dt className="text-xs text-muted-foreground">Waiting for delivery</dt>
          <dd className="text-lg font-semibold" data-testid="orders-open-count">
            {formatCount(open.count)} order{open.count === 1 ? "" : "s"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Order value</dt>
          <dd className="text-lg font-semibold tabular-nums" data-testid="orders-open-value">
            {money(open.value)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Estimated profit (owner only)</dt>
          <dd className="text-lg font-semibold tabular-nums" data-testid="orders-open-profit">
            {money(open.profit)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Shops waiting</dt>
          <dd className="text-lg font-semibold">{formatCount(open.shops)}</dd>
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-4">Not in sales, profit or what shops owe until delivered. Their stock is reserved so it can&apos;t be sold twice.</p>
      </dl>
      <nav aria-label="Order status" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="flex min-w-max gap-1 border-b">
          {TABS.map((tab) => (
            <Link
              key={tab.value}
              href={listHref("/orders", raw, { status: tab.value === "pending" ? null : tab.value, page: null })}
              aria-current={params.state === tab.value ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
                params.state === tab.value ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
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
            <SearchInput label="Search orders" placeholder="Order ID, invoice or shop" />
            <FilterSelect
              param="payment"
              label="Filter by payment status"
              options={[
                { value: "", label: "Any payment" },
                { value: "UNPAID", label: "Unpaid" },
                { value: "PARTIALLY_PAID", label: "Partially paid" },
                { value: "PAID", label: "Paid" },
              ]}
            />
            <div className="flex items-center gap-2">
              <DateFilter param="from" label="Ordered from" />
              <span className="text-sm text-muted-foreground" aria-hidden>
                –
              </span>
              <DateFilter param="to" label="Ordered to" />
            </div>
            <FilterSelect
              param="sort"
              label="Sort orders"
              defaultValue="newest"
              options={[
                { value: "newest", label: "Newest first" },
                { value: "oldest", label: "Oldest first" },
              ]}
            />
            <ClearFilters params={["q", "payment", "from", "to"]} />
          </>
        }
      >
        {rows.length === 0 ? (
          <ListEmpty filtered={filtered} icon={ClipboardList} noun="orders" createHint="Collect an order on a shop visit; complete its delivery on the next." />
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Order</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Shop</TableHead>
                    <TableHead className="text-right">Products</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead className="text-right">Order total</TableHead>
                    <TableHead className="text-right">Profit (est. until delivered)</TableHead>
                    <TableHead>Delivery</TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead className="pr-4">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((o) => (
                    <TableRow key={o.id} data-testid="order-row">
                      <TableCell className="pl-4">
                        <Link href={`/deliveries/${o.id}`} className="font-medium hover:underline" data-testid="order-row-number">
                          {o.orderNumber}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{o.invoiceNumber}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatCalendarDate(o.date)}
                        {o.deliveredOn && <span className="block text-xs text-muted-foreground">delivered {formatCalendarDate(o.deliveredOn)}</span>}
                      </TableCell>
                      <TableCell className="max-w-56">
                        <Link href={`/shops/${o.shop.id}`} className="block truncate hover:underline">
                          {o.shop.name}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{o.products}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatQuantity(o.quantity)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums" data-testid="order-row-total">
                        {money(o.total)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums" data-testid="order-row-profit">
                        {money(o.profit)}
                      </TableCell>
                      <TableCell>
                        <OrderStatusBadge status={o.state} />
                      </TableCell>
                      <TableCell>
                        {o.state === "DELIVERED" ? (
                          <PaymentStatusBadge status={o.paymentStatus} />
                        ) : (
                          <span className="text-xs text-muted-foreground">{o.state === "CANCELLED" ? "—" : "Unpaid"}</span>
                        )}
                      </TableCell>
                      <TableCell className="pr-4">
                        <div className="flex items-center justify-end gap-1">
                          {o.state === "PENDING_DELIVERY" && (
                            <>
                              <Link href={`/deliveries/${o.id}/edit#complete`} className="inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium whitespace-nowrap hover:bg-muted" data-testid="order-row-complete">
                                <Truck className="size-3.5" aria-hidden />
                                Complete delivery
                              </Link>
                              <Link href={`/deliveries/${o.id}/edit`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Edit ${o.orderNumber}`} title="Edit order">
                                <PencilLine className="size-4" aria-hidden />
                              </Link>
                            </>
                          )}
                          <Link href={`/deliveries/${o.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`View ${o.orderNumber}`} title="View">
                            <ChevronRight className="size-4" aria-hidden />
                          </Link>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="divide-y lg:hidden">
              {rows.map((o) => (
                <li key={o.id} className="flex flex-col gap-2 px-4 py-3" data-testid="order-row-mobile">
                  <Link href={`/deliveries/${o.id}`} className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col">
                      <span className="font-medium">{o.orderNumber}</span>
                      <span className="truncate text-sm">{o.shop.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatCalendarDate(o.date)} · {o.products} product{o.products === 1 ? "" : "s"} · {formatQuantity(o.quantity)}
                      </span>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 text-sm">
                      <span className="font-medium tabular-nums">{money(o.total)}</span>
                      <OrderStatusBadge status={o.state} />
                    </div>
                  </Link>
                  {o.state === "PENDING_DELIVERY" && (
                    <div className="flex gap-2">
                      <Button asChild size="sm" className="h-9">
                        <Link href={`/deliveries/${o.id}/edit#complete`}>
                          <Truck aria-hidden />
                          Complete delivery
                        </Link>
                      </Button>
                      <Button asChild size="sm" variant="outline" className="h-9">
                        <Link href={`/deliveries/${o.id}/edit`}>Edit</Link>
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        <Pagination pathname="/orders" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="orders" />
      </ListCard>
      <p className="text-xs text-muted-foreground">Payment on a pending order: {ORDER_PAYMENT_LABEL.toLowerCase()}.</p>
    </>
  );
}
