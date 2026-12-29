import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ClipboardList, FileText, Scale, Truck, Wallet } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { OpeningBalanceCard } from "@/components/finance/opening-balance-card";
import { ShopRecordActions } from "@/components/master-data/party-record-actions";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { ActiveBadge, DeliveryStatusBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { getShopDeliveryHistory } from "@/lib/deliveries/queries";
import { formatCalendarDate, formatDateTime, formatMoney, formatQuantity } from "@/lib/format";
import { getShop } from "@/lib/master-data/shops";
import { isUuid } from "@/lib/master-data/validation";
import { listShopPendingOrders } from "@/lib/orders/queries";

export const metadata: Metadata = { title: "Shop" };

export default function ShopPage({ params }: PageProps<"/shops/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <ShopDetail params={params} />
      </Suspense>
    </div>
  );
}

async function ShopDetail({ params }: { params: PageProps<"/shops/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [shop, history, { currency }, openOrders] = await Promise.all([getShop(id), getShopDeliveryHistory(id), getBusinessContext(), listShopPendingOrders(id)]);
  if (!shop) notFound();

  return (
    <>
      <DetailHeader
        back={{ href: "/shops", label: "All shops" }}
        title={shop.name}
        badge={<ActiveBadge active={shop.isActive} />}
        subtitle={shop.city && <p className="text-sm text-muted-foreground">{shop.city}</p>}
        actions={
          <div className="flex flex-wrap gap-2 md:justify-end">
            {shop.isActive && (
              <Button asChild className="h-9 px-3">
                <Link href={`/orders/new?shop=${shop.id}`}>
                  <ClipboardList aria-hidden />
                  Collect order
                </Link>
              </Button>
            )}
            {Number(shop.outstanding) > 0 && (
              <Button asChild variant="outline" className="h-9 px-3">
                <Link href={`/payments/collect?shop=${shop.id}`}>
                  <Wallet aria-hidden />
                  Record payment
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" className="h-9 px-3">
              <Link href={`/payments/adjustments/new?shop=${shop.id}`}>
                <Scale aria-hidden />
                Adjust outstanding balance
              </Link>
            </Button>
            <ShopRecordActions id={shop.id} name={shop.name} isActive={shop.isActive} inUse={shop.inUse} />
          </div>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>
              <h3>Details</h3>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                { label: "Owner / contact person", value: shop.ownerName },
                { label: "Phone", value: shop.phone ? <a href={`tel:${shop.phone.replace(/\s+/g, "")}`} className="hover:underline">{shop.phone}</a> : null },
                { label: "Email", value: shop.email },
                { label: "City / town", value: shop.city },
                { label: "Address", value: shop.address, wide: true },
                { label: "Notes (internal)", value: shop.notes, wide: true },
                { label: "Created", value: formatDateTime(shop.createdAt) },
                { label: "Last updated", value: formatDateTime(shop.updatedAt) },
              ]}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Account</h3>
            </CardTitle>
            <CardDescription>Deliveries and payments for this shop</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Outstanding balance</p>
              <p className="text-2xl font-semibold" data-testid="shop-outstanding">
                {formatMoney(shop.outstanding, currency)}
              </p>
            </div>
            <DetailList
              items={[
                { label: "Opening balance", value: <span data-testid="shop-account-opening">{formatMoney(shop.opening?.amount ?? "0.00", currency)}</span> },
                { label: "Invoiced (sales)", value: <span data-testid="shop-account-invoiced">{formatMoney(shop.account.invoiced, currency)}</span> },
                { label: "Payments received", value: <span data-testid="shop-account-paid">{formatMoney(shop.account.paid, currency)}</span> },
                { label: "Deliveries", value: String(shop.counts.deliveries) },
                { label: "Payments", value: String(shop.counts.payments) },
              ]}
            />
            <Link href={`/payments/shops/${shop.id}`} className="text-sm font-medium hover:underline">
              Account, payments and statement →
            </Link>
          </CardContent>
        </Card>
      </div>

      <OpeningBalanceCard party="shop" id={shop.id} opening={shop.opening} currency={currency} />

      {/* T134: orders waiting for delivery: already sales, not yet part of what the shop owes. */}
      <Card data-testid="shop-open-orders">
        <CardHeader>
          <CardTitle>
            <h3>Pending orders</h3>
          </CardTitle>
          <CardDescription>
            {openOrders.length === 0
              ? "No orders waiting for delivery."
              : `${openOrders.length} waiting, ${formatMoney(openOrders.reduce((sum, o) => sum + Number(o.total), 0).toFixed(2), currency)} · not in the balance until delivered`}
          </CardDescription>
        </CardHeader>
        {openOrders.length > 0 && (
          <CardContent className="flex flex-col gap-2">
            {openOrders.map((o) => (
              <div key={o.id} className="flex flex-col gap-1 rounded-lg border p-3 text-sm sm:flex-row sm:items-center sm:justify-between" data-testid="shop-open-order">
                <span className="min-w-0">
                  <Link href={`/deliveries/${o.id}`} className="font-medium hover:underline">
                    {o.number}
                  </Link>
                  <span className="text-muted-foreground">
                    {" "}
                    · {formatCalendarDate(o.date)} · {o.products} product{o.products === 1 ? "" : "s"} · {formatMoney(o.total, currency)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  <OrderStatusBadge status="PENDING_DELIVERY" />
                  <Link href={`/deliveries/${o.id}/edit#complete`} className="inline-flex items-center gap-1 font-medium underline underline-offset-2">
                    <Truck className="size-3.5" aria-hidden />
                    Complete delivery
                  </Link>
                </span>
              </div>
            ))}
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>Delivery history</h3>
          </CardTitle>
          <CardDescription>
            {history.total === 0
              ? "Invoices for this shop appear here after its first delivery."
              : `${history.total} invoice${history.total === 1 ? "" : "s"}${history.total > history.rows.length ? `, latest ${history.rows.length} shown` : ""}`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {history.rows.length === 0 ? (
            <EmptyState icon={FileText} title="No invoices yet" description="Deliveries to this shop and their invoices will be listed here." compact />
          ) : (
            <ul className="divide-y" data-testid="shop-invoices">
              {history.rows.map((invoice) => (
                <li key={invoice.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between" data-testid="shop-invoice">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <Link href={`/deliveries/${invoice.id}`} className="text-sm font-medium hover:underline">
                      {invoice.number}
                      {invoice.orderNumber && <span className="font-normal text-muted-foreground"> · {invoice.orderNumber}</span>}
                    </Link>
                    <span className="text-xs text-muted-foreground">{formatCalendarDate(invoice.date)}</span>
                    <span className="text-xs text-muted-foreground" data-testid="shop-invoice-products">
                      {invoice.products.map((p) => `${p.name} × ${formatQuantity(p.quantity)} ${p.unit}`).join(", ")}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-row items-center gap-2 sm:flex-col sm:items-end sm:gap-1">
                    <span className="text-sm font-medium tabular-nums">{formatMoney(invoice.total, currency)}</span>
                    {invoice.status === "VOIDED" ? (
                      <DeliveryStatusBadge status="VOIDED" />
                    ) : invoice.pending ? (
                      <OrderStatusBadge status="PENDING_DELIVERY" />
                    ) : (
                      <PaymentStatusBadge status={invoice.paymentStatus} />
                    )}
                    {invoice.status === "POSTED" && Number(invoice.outstanding) > 0 && (
                      <span className="text-xs text-muted-foreground tabular-nums">{formatMoney(invoice.outstanding, currency)} due</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {history.total > 0 && (
            <Link href={`/invoices?shop=${shop.id}`} className="self-start text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
              All invoices for this shop →
            </Link>
          )}
        </CardContent>
      </Card>
    </>
  );
}
