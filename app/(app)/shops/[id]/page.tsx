import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FileText } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { ShopRecordActions } from "@/components/master-data/party-record-actions";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { ActiveBadge, PaymentStatusBadge, RecordStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatDateTime, formatMoney } from "@/lib/format";
import { getShop } from "@/lib/master-data/shops";
import { isUuid } from "@/lib/master-data/validation";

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
  const [shop, { currency }] = await Promise.all([getShop(id), getBusinessContext()]);
  if (!shop) notFound();

  return (
    <>
      <DetailHeader
        back={{ href: "/shops", label: "All shops" }}
        title={shop.name}
        badge={<ActiveBadge active={shop.isActive} />}
        subtitle={shop.city && <p className="text-sm text-muted-foreground">{shop.city}</p>}
        actions={<ShopRecordActions id={shop.id} name={shop.name} isActive={shop.isActive} inUse={shop.inUse} />}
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
                { label: "Deliveries", value: String(shop.counts.deliveries) },
                { label: "Payments", value: String(shop.counts.payments) },
              ]}
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>Recent invoices</h3>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {shop.recentInvoices.length === 0 ? (
            <EmptyState icon={FileText} title="No invoices yet" description="Deliveries to this shop and their invoices will be listed here." compact />
          ) : (
            <ul className="divide-y" data-testid="shop-invoices">
              {shop.recentInvoices.map((invoice) => (
                <li key={invoice.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-col">
                    <span className="text-sm font-medium">{invoice.number}</span>
                    <span className="text-xs text-muted-foreground">{formatCalendarDate(invoice.date)}</span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-medium tabular-nums">{formatMoney(invoice.total, currency)}</span>
                    {invoice.status === "VOIDED" ? <RecordStatusBadge status="VOIDED" /> : <PaymentStatusBadge status={invoice.paymentStatus} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
