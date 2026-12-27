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
import { voidSupplierPayment } from "@/lib/finance/other-actions";
import { getSupplierPayment } from "@/lib/finance/queries";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { formatCalendarDate, formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Supplier payment" };

export default function SupplierPaymentPage({ params }: PageProps<"/payments/supplier-payments/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: { params: PageProps<"/payments/supplier-payments/[id]">["params"] }) {
  const { id } = await params;
  const p = await getSupplierPayment(id);
  if (!p) notFound();
  const currency = p.business.currency;
  return (
    <div className="flex flex-col gap-6">
      <DetailHeader
        back={{ href: "/payments/supplier-payments", label: "Supplier payments" }}
        title={p.number}
        badge={<RecordStatusBadge status={p.status} />}
        subtitle={
          <p className="text-sm text-muted-foreground">
            <Link href={`/payments/suppliers/${p.supplier.id}`} className="font-medium text-foreground hover:underline">
              {p.supplier.name}
            </Link>{" "}
            · paid {formatCalendarDate(p.date)} · recorded {formatDateTime(p.createdAt, p.business.timezone)} by {p.createdBy}
          </p>
        }
        actions={
          <div className="flex flex-wrap gap-2 md:justify-end print:hidden">
            <Button asChild variant="outline" className="h-9 px-3">
              <Link href={`/payments/supplier-payments/${p.id}/voucher`}>
                <Printer aria-hidden />
                Voucher
              </Link>
            </Button>
            {p.status === "POSTED" && (
              <ReasonDialog
                id={p.id}
                action={voidSupplierPayment}
                trigger="Void payment"
                icon={<Ban aria-hidden />}
                title={`Void ${p.number}?`}
                description="The purchases it paid become payable again, its cashbook entry is reversed, and the payment stays on record marked VOID. This can't be undone."
                confirmLabel="Void payment"
                keepLabel="Keep payment"
              />
            )}
          </div>
        }
      />
      {p.voided && (
        <p className="rounded-xl border bg-muted/40 px-4 py-3 text-sm" data-testid="supplier-payment-voided">
          Voided {formatDateTime(p.voided.at, p.business.timezone)} by {p.voided.by}. Reason: {p.voided.reason}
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
                { label: "Amount", value: <Money value={p.amount} currency={currency} className="text-lg font-semibold" testId="supplier-payment-amount" /> },
                { label: "Method", value: PAYMENT_METHOD_LABEL[p.method] },
                { label: "Reference", value: p.reference },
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
            <ul className="divide-y">
              {p.items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-sm" data-testid="supplier-payment-item">
                  <span className="flex flex-col">
                    <Link href={i.kind === "opening" ? `/suppliers/${p.supplier.id}` : `/purchases/${i.id}`} className="font-medium hover:underline">
                      {i.number}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {i.kind === "opening" ? "Opening balance · " : ""}
                      {formatCalendarDate(i.date)} · total <Money value={i.total} currency={currency} />
                    </span>
                  </span>
                  <span className="flex flex-col items-end">
                    <Money value={i.applied} currency={currency} className="font-medium" />
                    <span className="text-xs text-muted-foreground">
                      <Money value={i.outstanding} currency={currency} /> still owed
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
