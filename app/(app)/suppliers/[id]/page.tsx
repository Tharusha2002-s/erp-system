import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ShoppingCart, Wallet } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { OpeningBalanceCard } from "@/components/finance/opening-balance-card";
import { SupplierRecordActions } from "@/components/master-data/party-record-actions";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { ActiveBadge, PaymentStatusBadge, PurchaseStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatDateTime, formatMoney } from "@/lib/format";
import { getSupplier } from "@/lib/master-data/suppliers";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Supplier" };

export default function SupplierPage({ params }: PageProps<"/suppliers/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <SupplierDetail params={params} />
      </Suspense>
    </div>
  );
}

async function SupplierDetail({ params }: { params: PageProps<"/suppliers/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [supplier, { currency }] = await Promise.all([getSupplier(id), getBusinessContext()]);
  if (!supplier) notFound();

  return (
    <>
      <DetailHeader
        back={{ href: "/suppliers", label: "All suppliers" }}
        title={supplier.name}
        badge={<ActiveBadge active={supplier.isActive} />}
        actions={
          <div className="flex flex-wrap gap-2 md:justify-end">
            {Number(supplier.outstanding) > 0 && (
              <Button asChild className="h-9 px-3">
                <Link href={`/payments/pay-supplier?supplier=${supplier.id}`}>
                  <Wallet aria-hidden />
                  Pay supplier
                </Link>
              </Button>
            )}
            <SupplierRecordActions id={supplier.id} name={supplier.name} isActive={supplier.isActive} inUse={supplier.inUse} />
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
                { label: "Contact person", value: supplier.contactPerson },
                { label: "Phone", value: supplier.phone ? <a href={`tel:${supplier.phone.replace(/\s+/g, "")}`} className="hover:underline">{supplier.phone}</a> : null },
                { label: "Email", value: supplier.email },
                { label: "Business registration number", value: supplier.registrationNo },
                { label: "Address", value: supplier.address, wide: true },
                { label: "Notes", value: supplier.notes, wide: true },
                { label: "Created", value: formatDateTime(supplier.createdAt) },
                { label: "Last updated", value: formatDateTime(supplier.updatedAt) },
              ]}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Account</h3>
            </CardTitle>
            <CardDescription>Purchases and payments with this supplier</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Outstanding payable</p>
              <p className="text-2xl font-semibold" data-testid="supplier-outstanding">
                {formatMoney(supplier.outstanding, currency)}
              </p>
            </div>
            <DetailList
              items={[
                { label: "Opening balance", value: <span data-testid="supplier-account-opening">{formatMoney(supplier.opening.current?.amount ?? "0.00", currency)}</span> },
                { label: "Purchases", value: String(supplier.counts.purchases) },
                { label: "GRNs", value: String(supplier.counts.grns) },
                { label: "Payments", value: String(supplier.counts.payments) },
                { label: "Stock batches", value: String(supplier.counts.batches) },
              ]}
            />
            <Link href={`/payments/suppliers/${supplier.id}`} className="text-sm font-medium hover:underline">
              Account and payment history →
            </Link>
          </CardContent>
        </Card>
      </div>

      <OpeningBalanceCard party="supplier" id={supplier.id} opening={supplier.opening.current} voided={supplier.opening.voided} currency={currency} />

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>Recent purchases</h3>
          </CardTitle>
          <CardAction className="flex gap-3 text-xs font-medium">
            <Link href={`/purchases?supplier=${supplier.id}`} className="text-muted-foreground hover:text-foreground">
              View all purchases
            </Link>
            {supplier.isActive && (
              <Link href={`/purchases/new?supplier=${supplier.id}`} className="text-muted-foreground hover:text-foreground">
                New purchase
              </Link>
            )}
          </CardAction>
        </CardHeader>
        <CardContent>
          {supplier.recentPurchases.length === 0 ? (
            <EmptyState icon={ShoppingCart} title="No purchases yet" description="Purchases from this supplier will be listed here." compact />
          ) : (
            <ul className="divide-y" data-testid="supplier-purchases">
              {supplier.recentPurchases.map((purchase) => (
                <li key={purchase.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 flex-col">
                    <Link href={`/purchases/${purchase.id}`} className="text-sm font-medium hover:underline">
                      {purchase.number}
                    </Link>
                    <span className="text-xs text-muted-foreground">{formatCalendarDate(purchase.date)}</span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-medium tabular-nums">{formatMoney(purchase.total, currency)}</span>
                    <span className="flex flex-wrap justify-end gap-1">
                      <PurchaseStatusBadge status={purchase.status} />
                      {purchase.status !== "DRAFT" && purchase.status !== "CANCELLED" && <PaymentStatusBadge status={purchase.paymentStatus} />}
                    </span>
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
