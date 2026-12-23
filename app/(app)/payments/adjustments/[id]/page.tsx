import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Printer, Undo2 } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ReasonDialog } from "@/components/finance/reason-dialog";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getShopAdjustment } from "@/lib/finance/queries";
import { ADJUSTMENT_TYPE_LABEL, DIRECTION_LABEL } from "@/lib/finance/rules";
import { reverseShopAdjustment } from "@/lib/finance/shop-actions";
import { formatCalendarDate, formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Balance adjustment" };

export default function AdjustmentPage({ params }: PageProps<"/payments/adjustments/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: { params: PageProps<"/payments/adjustments/[id]">["params"] }) {
  const { id } = await params;
  const a = await getShopAdjustment(id);
  if (!a) notFound();
  const currency = a.business.currency;
  const canReverse = a.type !== "REVERSAL" && !a.reversedBy;
  return (
    <div className="flex flex-col gap-6">
      <DetailHeader
        back={{ href: "/payments/adjustments", label: "Balance adjustments" }}
        title={a.number}
        subtitle={
          <p className="text-sm text-muted-foreground">
            <Link href={`/payments/shops/${a.shop.id}`} className="font-medium text-foreground hover:underline">
              {a.shop.name}
            </Link>{" "}
            · {formatCalendarDate(a.date)} · recorded {formatDateTime(a.createdAt, a.business.timezone)} by {a.by}
          </p>
        }
        actions={
          <div className="flex flex-wrap gap-2 md:justify-end print:hidden">
            <Button asChild variant="outline" className="h-9 px-3">
              <Link href={`/payments/adjustments/${a.id}/note`}>
                <Printer aria-hidden />
                Print note
              </Link>
            </Button>
            {canReverse && (
              <ReasonDialog
                id={a.id}
                action={reverseShopAdjustment}
                trigger="Reverse adjustment"
                icon={<Undo2 aria-hidden />}
                title={`Reverse ${a.number}?`}
                description={`A new reversal is recorded that ${a.direction === "REDUCTION" ? "puts the reduced amount back on the same invoices" : "removes this increase"}. ${a.number} stays in the history, linked to its reversal.`}
                confirmLabel="Reverse adjustment"
                destructive={false}
              />
            )}
          </div>
        }
      />
      {a.reversedBy && (
        <p className="rounded-xl border bg-muted/40 px-4 py-3 text-sm" data-testid="adjustment-reversed">
          Reversed by{" "}
          <Link href={`/payments/adjustments/${a.reversedBy.id}`} className="font-medium hover:underline">
            {a.reversedBy.number}
          </Link>
          .
        </p>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Adjustment</h3>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                { label: "Type", value: `${ADJUSTMENT_TYPE_LABEL[a.type]}${a.reversalOf ? ` of ${a.reversalOf.number}` : ""}` },
                { label: "Direction", value: DIRECTION_LABEL[a.direction] },
                { label: "Amount", value: <Money value={a.amount} currency={currency} className="text-lg font-semibold" testId="adjustment-amount" /> },
                {
                  label: "Balance",
                  value: (
                    <span data-testid="adjustment-balance">
                      <Money value={a.before} currency={currency} /> → <Money value={a.after} currency={currency} className="font-semibold" />
                    </span>
                  ),
                },
                { label: "Reason", value: a.reason, wide: true },
                { label: "Notes", value: a.notes, wide: true },
              ]}
            />
            {a.reversalOf && (
              <p className="mt-3 text-sm">
                Reverses{" "}
                <Link href={`/payments/adjustments/${a.reversalOf.id}`} className="font-medium hover:underline" data-testid="reverses-link">
                  {a.reversalOf.number}
                </Link>
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>{a.direction === "REDUCTION" && a.type !== "REVERSAL" ? "Applied to" : "Settlement"}</h3>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {a.appliedTo.length > 0 && (
              <ul className="divide-y" data-testid="adjustment-applied">
                {a.appliedTo.map((x) => (
                  <li key={x.id} className="flex justify-between gap-3 py-1.5">
                    <Link href={x.href} className="font-medium hover:underline">
                      {x.number}
                    </Link>
                    <Money value={x.amount} currency={currency} />
                  </li>
                ))}
              </ul>
            )}
            {a.itemOutstanding !== null && (
              <p>
                Still due on this increase: <Money value={a.itemOutstanding} currency={currency} className="font-semibold" testId="increase-outstanding" />
              </p>
            )}
            {a.settledBy.length > 0 && <p className="text-muted-foreground">Settled by: {a.settledBy.map((s) => `${s.number} (${s.amount})`).join(", ")}</p>}
            {a.appliedTo.length === 0 && a.itemOutstanding === null && <p className="text-muted-foreground">Nothing to show.</p>}
            <p className="text-xs text-muted-foreground">Not a payment: the cashbook is not affected.</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
