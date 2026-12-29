import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, CircleCheck, Printer, ReceiptText, Truck } from "lucide-react";
import { ReasonDialog } from "@/components/finance/reason-dialog";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { DeliveryStatusBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCalendarDate, formatDateTime, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { cancelOrder, closeOrder } from "@/lib/orders/actions";
import { getOrder } from "@/lib/orders/queries";
import { ORDER_PAYMENT_LABEL } from "@/lib/orders/rules";

export const metadata: Metadata = { title: "Order" };

/** One shop order (T132): what was ordered, delivered and still to deliver, its deliveries and actions. */
export default function OrderPage({ params }: PageProps<"/orders/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <Suspense fallback={<DetailSkeleton />}>
        <Order params={params} />
      </Suspense>
    </div>
  );
}

async function Order({ params }: { params: PageProps<"/orders/[id]">["params"] }) {
  const { id } = await params;
  const order = await getOrder(id);
  if (!order) notFound();
  const money = (value: string) => formatMoney(value, order.currency);
  const open = order.status === "PENDING" || order.status === "PARTIALLY_DELIVERED";
  return (
    <>
      <PageIntro
        back={{ href: "/orders", label: "Orders" }}
        actions={
          <div className="flex flex-wrap gap-2">
            {open && order.shop.isActive && (
              <Button asChild className="h-9 px-4">
                <Link href={`/deliveries/new?order=${order.id}`} data-testid="order-deliver">
                  <Truck aria-hidden />
                  {order.status === "PENDING" ? "Deliver this order" : "Deliver the rest"}
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" className="h-9 px-4">
              <Link href={`/orders/${order.id}/receipt`} data-testid="order-print-thermal">
                <ReceiptText aria-hidden />
                Print (thermal)
              </Link>
            </Button>
            <Button asChild variant="outline" className="h-9 px-4">
              <Link href={`/orders/${order.id}/confirmation`} data-testid="order-print-a4">
                <Printer aria-hidden />
                Print A4
              </Link>
            </Button>
            {order.status === "PENDING" && (
              <ReasonDialog
                id={order.id}
                action={cancelOrder}
                trigger="Cancel order"
                icon={<Ban aria-hidden />}
                title={`Cancel ${order.number}?`}
                description="Nothing was delivered or paid on it: the order is kept, marked Cancelled. Stock, sales and the shop's balance don't change."
                confirmLabel="Cancel order"
                keepLabel="Keep order"
              />
            )}
            {order.status === "PARTIALLY_DELIVERED" && (
              <ReasonDialog
                id={order.id}
                action={closeOrder}
                trigger="Close order"
                icon={<CircleCheck aria-hidden />}
                title={`Close ${order.number}?`}
                description="What is still to deliver will not be delivered: the order becomes Delivered with what its deliveries carried. Nothing else changes."
                confirmLabel="Close order"
                keepLabel="Keep it open"
                destructive={false}
              />
            )}
          </div>
        }
      />
      <PageHeading badge={<OrderStatusBadge status={order.status} />}>Order {order.number}</PageHeading>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>
              <h2>Ordered and delivered</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="px-0">
            <div className="overflow-x-auto">
              <Table data-testid="order-detail-lines">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Product</TableHead>
                    <TableHead className="text-right">Ordered</TableHead>
                    <TableHead className="text-right">Unit price</TableHead>
                    <TableHead className="text-right">Subtotal</TableHead>
                    <TableHead className="text-right">Delivered</TableHead>
                    <TableHead className="pr-6 text-right">Still to deliver</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.lines.map((line) => (
                    <TableRow key={line.productId} data-testid="order-detail-line">
                      <TableCell className="pl-6">
                        <span className="block font-medium">{line.nameEn}</span>
                        {line.name !== line.nameEn && <span className="block text-xs text-muted-foreground">{line.name}</span>}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums">
                        {formatQuantity(line.ordered)} {line.unit}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatUnitPrice(line.unitPrice)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(line.lineTotal)}</TableCell>
                      <TableCell className="text-right tabular-nums" data-testid="order-detail-delivered">
                        {formatQuantity(line.delivered)}
                      </TableCell>
                      <TableCell className="pr-6 text-right font-medium tabular-nums" data-testid="order-detail-remaining">
                        {formatQuantity(line.remaining)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="flex justify-between px-6 pt-3 text-sm font-semibold">
              <span>Expected total</span>
              <span className="tabular-nums" data-testid="order-detail-total">
                {money(order.expectedTotal)}
              </span>
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Order</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-muted-foreground">Shop</dt>
                <dd className="text-right">
                  <Link href={`/shops/${order.shop.id}`} className="font-medium hover:underline">
                    {order.shop.name}
                  </Link>
                </dd>
                <dt className="text-muted-foreground">Order date</dt>
                <dd className="text-right">{formatCalendarDate(order.date)}</dd>
                <dt className="text-muted-foreground">Collected by</dt>
                <dd className="text-right">{order.createdBy}</dd>
                <dt className="text-muted-foreground">Payment</dt>
                <dd className="text-right" data-testid="order-payment">
                  {order.deliveries.some((d) => d.status === "POSTED") ? "On its delivery invoices" : ORDER_PAYMENT_LABEL}
                </dd>
                {order.closed && (
                  <>
                    <dt className="text-muted-foreground">{order.status === "CANCELLED" ? "Cancelled" : "Closed"}</dt>
                    <dd className="text-right" data-testid="order-closed">
                      {formatDateTime(order.closed.at, order.timezone)} by {order.closed.by}
                      {order.closed.reason && <span className="block text-xs text-muted-foreground">{order.closed.reason}</span>}
                    </dd>
                  </>
                )}
              </dl>
              {order.notes && <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">{order.notes}</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Shop&apos;s balance (internal)</h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1 text-sm">
              <span className="text-lg font-semibold tabular-nums" data-testid="order-shop-outstanding">
                {money(order.shopOutstanding)}
              </span>
              <span className="text-muted-foreground">Owed from delivered invoices. Orders are never owed money and this is never printed on an order.</span>
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Deliveries</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {order.deliveries.length === 0 ? (
            <p className="px-6 text-sm text-muted-foreground">Not delivered yet. The sale, stock and payment are recorded when it is delivered.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table data-testid="order-deliveries">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Invoice</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead className="pr-6">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.deliveries.map((d) => (
                    <TableRow key={d.id} data-testid="order-delivery">
                      <TableCell className="pl-6">
                        <Link href={`/deliveries/${d.id}`} className="font-medium hover:underline">
                          {d.number}
                        </Link>
                        {d.extras > 0 && <span className="block text-xs text-muted-foreground">+ {d.extras} product{d.extras === 1 ? "" : "s"} not on the order</span>}
                      </TableCell>
                      <TableCell>{formatCalendarDate(d.date)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(d.total)}</TableCell>
                      <TableCell>{d.status === "POSTED" ? <PaymentStatusBadge status={d.paymentStatus} /> : "—"}</TableCell>
                      <TableCell className="pr-6">
                        <DeliveryStatusBadge status={d.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
