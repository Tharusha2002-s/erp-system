import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, Printer } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ReasonDialog } from "@/components/finance/reason-dialog";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { RecordStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getShopPayment } from "@/lib/finance/queries";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { voidShopPayment } from "@/lib/finance/shop-actions";
import { formatCalendarDate, formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Shop payment" };

export default function ShopPaymentPage({ params }: PageProps<"/payments/received/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: { params: PageProps<"/payments/received/[id]">["params"] }) {
  const { id } = await params;
  const p = await getShopPayment(id);
  if (!p) notFound();
  const currency = p.business.currency;
  return (
    <div className="flex flex-col gap-6">
      <DetailHeader
        back={{ href: "/payments/received", label: "Shop payments" }}
        title={p.number}
        badge={<RecordStatusBadge status={p.status} />}
        subtitle={
          <p className="text-sm text-muted-foreground">
            <Link href={`/payments/shops/${p.shop.id}`} className="font-medium text-foreground hover:underline">
              {p.shop.name}
            </Link>{" "}
            · paid {formatCalendarDate(p.date)} · recorded {formatDateTime(p.createdAt, p.business.timezone)} by {p.createdBy}
          </p>
        }
        actions={
          <div className="flex flex-wrap gap-2 md:justify-end print:hidden">
            <Button asChild variant="outline" className="h-9 px-3">
              <Link href={`/payments/received/${p.id}/receipt`}>
                <Printer aria-hidden />
                Receipt
              </Link>
            </Button>
            {p.status === "POSTED" && (
              <ReasonDialog
                id={p.id}
                action={voidShopPayment}
                trigger="Void payment"
                icon={<Ban aria-hidden />}
                title={`Void ${p.number}?`}
                description="The invoices it paid become outstanding again, its cashbook entry is reversed, and the payment stays on record marked VOID. This can't be undone."
                confirmLabel="Void payment"
                keepLabel="Keep payment"
              />
            )}
          </div>
        }
      />
      {p.voided && (
        <p className="rounded-xl border bg-muted/40 px-4 py-3 text-sm" data-testid="payment-voided">
          Voided {formatDateTime(p.voided.at, p.business.timezone)} by {p.voided.by}. Reason: {p.voided.reason}
          {p.replacedBy && (
            <>
              {" "}
              Replaced by{" "}
              <Link href={`/payments/received/${p.replacedBy.id}`} className="font-medium underline underline-offset-2" data-testid="payment-replaced-by">
                {p.replacedBy.number}
              </Link>
              .
            </>
          )}
        </p>
      )}
      {p.replaces && (
        <p className="rounded-xl border bg-muted/40 px-4 py-3 text-sm" data-testid="payment-replaces">
          Replaces{" "}
          <Link href={`/payments/received/${p.replaces.id}`} className="font-medium underline underline-offset-2">
            {p.replaces.number}
          </Link>
          : the invoice was edited below what was paid, so this receipt keeps the smaller amount and the difference was handed back.
        </p>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Payment</h3>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                { label: "Amount", value: <Money value={p.amount} currency={currency} className="text-lg font-semibold" testId="payment-amount" /> },
                { label: "Method", value: PAYMENT_METHOD_LABEL[p.method] },
                { label: "Reference", value: p.reference },
                { label: "Cashbook", value: p.cashbook ? (p.cashbook.reversed ? "Money in, reversed" : "Money in") : "—" },
                { label: "Notes", value: p.notes, wide: true },
              ]}
            />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>
              <h3>Applied to</h3>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y" data-testid="payment-items">
              {p.items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-sm" data-testid="payment-item">
                  <span className="flex flex-col">
                    <Link href={i.kind === "invoice" ? `/deliveries/${i.id}` : `/payments/adjustments/${i.id}`} className="font-medium hover:underline">
                      {i.number}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {i.kind === "invoice" ? "Invoice" : i.opening ? "Opening balance" : "Balance increase"} · {formatCalendarDate(i.date)} · total <Money value={i.total} currency={currency} />
                    </span>
                  </span>
                  <span className="flex flex-col items-end">
                    <Money value={i.applied} currency={currency} className="font-medium" testId="payment-item-applied" />
                    <span className="text-xs text-muted-foreground">
                      <Money value={i.outstanding} currency={currency} /> still due
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-muted-foreground">
              Shop balance now: <Money value={p.shopOutstanding} currency={currency} className="font-medium text-foreground" testId="payment-shop-balance" />
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
