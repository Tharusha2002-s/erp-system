import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, Scale, Wallet } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { DetailHeader, DetailSkeleton } from "@/components/page-parts";
import { ActiveBadge, DeliveryStatusBadge, OrderStatusBadge, PaymentStatusBadge, RecordStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { getShopAccount } from "@/lib/finance/queries";
import { ADJUSTMENT_TYPE_LABEL, PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { formatCalendarDate } from "@/lib/format";

export const metadata: Metadata = { title: "Shop account" };

export default function ShopAccountPage({ params }: PageProps<"/payments/shops/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Account params={params} />
    </Suspense>
  );
}

async function Account({ params }: { params: PageProps<"/payments/shops/[id]">["params"] }) {
  const { id } = await params;
  const [account, { currency }] = await Promise.all([getShopAccount(id), getBusinessContext()]);
  if (!account) notFound();
  const { shop, balance, items } = account;
  const owes = Number(balance.outstanding) > 0;
  return (
    <div className="flex flex-col gap-6">
      <DetailHeader
        back={{ href: "/payments/receivables", label: "Shop balances" }}
        title={shop.name}
        badge={!shop.isActive ? <ActiveBadge active={false} /> : undefined}
        subtitle={
          <p className="text-sm text-muted-foreground">
            Account · <Link href={`/shops/${shop.id}`} className="hover:underline">shop details</Link>
          </p>
        }
        actions={
          <div className="flex flex-wrap gap-2 md:justify-end">
            {owes && (
              <Button asChild className="h-9 px-3">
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
            <Button asChild variant="outline" className="h-9 px-3">
              <Link href={`/payments/shops/${shop.id}/statement`}>
                <FileText aria-hidden />
                Statement
              </Link>
            </Button>
          </div>
        }
      />

      <Card>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-3 lg:grid-cols-6" data-testid="account-summary">
            {[
              ["Invoiced", balance.invoiced, "account-invoiced"],
              ["Paid", balance.paid, "account-paid"],
              ["Balance increases", balance.increases, "account-increases"],
              ["Balance reductions", balance.reductions, "account-reductions"],
            ].map(([label, value, testId]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium">
                  <Money value={value} currency={currency} testId={testId} />
                  {testId === "account-increases" && Number(balance.opening) > 0 && (
                    <span className="block text-xs font-normal text-muted-foreground" data-testid="account-opening">
                      incl. <Money value={balance.opening} currency={currency} /> opening balance (owed before the ERP)
                    </span>
                  )}
                </dd>
              </div>
            ))}
            <div className="sm:col-span-2">
              <dt className="text-xs text-muted-foreground">Outstanding balance</dt>
              <dd className="text-2xl font-semibold">
                <Money value={balance.outstanding} currency={currency} testId="account-outstanding" />
              </dd>
              <dd className="text-xs text-muted-foreground">
                {balance.openItems} open item{balance.openItems === 1 ? "" : "s"} · last payment {balance.lastPayment ? formatCalendarDate(balance.lastPayment) : "never"}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>Outstanding invoices</h3>
          </CardTitle>
          <CardDescription>What the shop still owes, oldest first</CardDescription>
        </CardHeader>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing outstanding.</p>
          ) : (
            <ul className="divide-y" data-testid="account-open-items">
              {items.map((i) => (
                <li key={`${i.kind}-${i.id}`} className="flex items-center justify-between gap-3 py-2 text-sm" data-testid="account-open-item">
                  <span className="flex flex-col">
                    <Link href={i.kind === "invoice" ? `/deliveries/${i.id}` : `/payments/adjustments/${i.id}`} className="font-medium hover:underline">
                      {i.number}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {i.kind === "invoice" ? "Invoice" : i.opening ? "Opening balance" : "Balance increase"} · {formatCalendarDate(i.day)} · total <Money value={i.amount} currency={currency} />
                    </span>
                  </span>
                  <Money value={i.outstanding} currency={currency} className="font-semibold" testId="open-item-outstanding" />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Payments</h3>
            </CardTitle>
            <CardDescription>Money received from this shop</CardDescription>
          </CardHeader>
          <CardContent>
            {account.payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments yet.</p>
            ) : (
              <ul className="divide-y" data-testid="account-payments">
                {account.payments.map((p) => (
                  <li key={p.id} className="flex items-start justify-between gap-3 py-2 text-sm" data-testid="account-payment">
                    <span className="flex min-w-0 flex-col">
                      <Link href={`/payments/received/${p.id}`} className="font-medium hover:underline">
                        {p.number}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {formatCalendarDate(p.date)} · {PAYMENT_METHOD_LABEL[p.method]}
                        {p.reference ? ` · ${p.reference}` : ""}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{p.items.join(", ")}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <Money value={p.amount} currency={currency} className={p.status === "VOIDED" ? "text-muted-foreground line-through" : "font-medium"} />
                      {p.status === "VOIDED" && <RecordStatusBadge status="VOIDED" />}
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
              <h3>Balance adjustments</h3>
            </CardTitle>
            <CardDescription>Discounts, write-offs and corrections (not payments)</CardDescription>
          </CardHeader>
          <CardContent>
            {account.adjustments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No adjustments.</p>
            ) : (
              <ul className="divide-y" data-testid="account-adjustments">
                {account.adjustments.map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 py-2 text-sm" data-testid="account-adjustment">
                    <span className="flex min-w-0 flex-col">
                      <Link href={`/payments/adjustments/${a.id}`} className="font-medium hover:underline">
                        {a.number}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {formatCalendarDate(a.date)} · {ADJUSTMENT_TYPE_LABEL[a.type]}
                        {a.reversalOf ? ` of ${a.reversalOf.number}` : ""}
                        {a.reversedBy ? ` · reversed by ${a.reversedBy.number}` : ""}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{a.reason}</span>
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">
                      {a.direction === "INCREASE" ? "+" : "−"}
                      <Money value={a.amount} currency={currency} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>All invoices</h3>
          </CardTitle>
          <CardDescription>
            <Link href={`/invoices?shop=${shop.id}`} className="hover:underline">
              Open in the invoice register →
            </Link>
          </CardDescription>
        </CardHeader>
        <CardContent>
          {account.invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No invoices yet.</p>
          ) : (
            <ul className="divide-y" data-testid="account-invoices">
              {account.invoices.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm" data-testid="account-invoice">
                  <span className="flex flex-col">
                    <Link href={`/deliveries/${inv.id}`} className="font-medium hover:underline">
                      {inv.number}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {formatCalendarDate(inv.date)} · total <Money value={inv.total} currency={currency} /> · paid <Money value={inv.paid} currency={currency} />
                      {Number(inv.adjusted) > 0 && (
                        <>
                          {" "}
                          · reduced <Money value={inv.adjusted} currency={currency} />
                        </>
                      )}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Money value={inv.outstanding} currency={currency} className="font-medium" testId="account-invoice-outstanding" />
                    {inv.status === "VOIDED" ? (
                      <DeliveryStatusBadge status="VOIDED" />
                    ) : inv.pending ? (
                      <OrderStatusBadge status="PENDING_DELIVERY" />
                    ) : (
                      <PaymentStatusBadge status={inv.paymentStatus} />
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
