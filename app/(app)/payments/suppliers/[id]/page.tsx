import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Wallet } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { DetailHeader, DetailSkeleton } from "@/components/page-parts";
import { PaymentStatusBadge, PurchaseStatusBadge, RecordStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { getSupplierAccount } from "@/lib/finance/queries";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { formatCalendarDate } from "@/lib/format";

export const metadata: Metadata = { title: "Supplier account" };

export default function SupplierAccountPage({ params }: PageProps<"/payments/suppliers/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Account params={params} />
    </Suspense>
  );
}

async function Account({ params }: { params: PageProps<"/payments/suppliers/[id]">["params"] }) {
  const { id } = await params;
  const [account, { currency }] = await Promise.all([getSupplierAccount(id), getBusinessContext()]);
  if (!account) notFound();
  const { supplier, balance } = account;
  return (
    <div className="flex flex-col gap-6">
      <DetailHeader
        back={{ href: "/payments/payables", label: "Supplier balances" }}
        title={supplier.name}
        subtitle={
          <p className="text-sm text-muted-foreground">
            Account · <Link href={`/suppliers/${supplier.id}`} className="hover:underline">supplier details</Link>
          </p>
        }
        actions={
          Number(balance.outstanding) > 0 ? (
            <Button asChild className="h-9 px-3">
              <Link href={`/payments/pay-supplier?supplier=${supplier.id}`}>
                <Wallet aria-hidden />
                Pay supplier
              </Link>
            </Button>
          ) : undefined
        }
      />
      <Card>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-5" data-testid="supplier-summary">
            {[
              ["Opening balance", balance.opening],
              ["Purchases", balance.purchased],
              ["Paid", balance.paid],
              ["Supplier credits", balance.adjusted],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium">
                  <Money value={value} currency={currency} />
                  {label === "Paid" && Number(balance.paidBefore) > 0 && (
                    <span className="block text-xs font-normal text-muted-foreground" data-testid="supplier-paid-before">
                      incl. <Money value={balance.paidBefore} currency={currency} /> already paid before the ERP (no cash)
                    </span>
                  )}
                </dd>
              </div>
            ))}
            <div>
              <dt className="text-xs text-muted-foreground">We owe</dt>
              <dd className="text-2xl font-semibold">
                <Money value={balance.outstanding} currency={currency} testId="supplier-account-outstanding" />
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Purchases</h3>
            </CardTitle>
            <CardDescription>Ordered or received purchases, oldest first{account.opening.current ? ", after the opening balance" : ""}</CardDescription>
          </CardHeader>
          <CardContent>
            {account.opening.current && (
              <div className="flex items-center justify-between gap-3 border-b pb-2 text-sm" data-testid="supplier-opening-item">
                <span className="flex flex-col">
                  <span className="font-medium">
                    {account.opening.current.number} · Opening balance
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Owed before the ERP · {formatCalendarDate(account.opening.current.date)} · total <Money value={account.opening.current.amount} currency={currency} />
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <Money value={account.opening.current.outstanding} currency={currency} className="font-medium" testId="supplier-opening-outstanding" />
                  <PaymentStatusBadge status={account.opening.current.paymentStatus} />
                </span>
              </div>
            )}
            {account.purchases.length === 0 ? (
              <p className="pt-2 text-sm text-muted-foreground">No purchases yet.</p>
            ) : (
              <ul className="divide-y" data-testid="supplier-purchases-pay">
                {account.purchases.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm" data-testid="supplier-purchase">
                    <span className="flex flex-col">
                      <Link href={`/purchases/${p.id}`} className="font-medium hover:underline">
                        {p.number}
                      </Link>
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        {formatCalendarDate(p.date)} · total <Money value={p.total} currency={currency} />
                        <PurchaseStatusBadge status={p.status} />
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <Money value={p.outstanding} currency={currency} className="font-medium" testId="supplier-purchase-outstanding" />
                      <PaymentStatusBadge status={p.paymentStatus} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Payments</h3>
            </CardTitle>
            <CardDescription>Money paid to this supplier</CardDescription>
          </CardHeader>
          <CardContent>
            {account.payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments yet.</p>
            ) : (
              <ul className="divide-y" data-testid="supplier-payments-list">
                {account.payments.map((p) => (
                  <li key={p.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                    <span className="flex min-w-0 flex-col">
                      <Link href={`/payments/supplier-payments/${p.id}`} className="font-medium hover:underline">
                        {p.number}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {formatCalendarDate(p.date)} · {PAYMENT_METHOD_LABEL[p.method]}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{p.items.join(", ")}</span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <Money value={p.amount} currency={currency} className={p.status === "VOIDED" ? "text-muted-foreground line-through" : "font-medium"} />
                      {p.status === "VOIDED" && <RecordStatusBadge status="VOIDED" />}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
