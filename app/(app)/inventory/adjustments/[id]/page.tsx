import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Undo2 } from "lucide-react";
import { Qty } from "@/components/inventory/parts";
import { ReverseAdjustment } from "@/components/inventory/reverse-adjustment";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatDateTime, formatMoney, formatQuantity } from "@/lib/format";
import { getAdjustment } from "@/lib/inventory/queries";
import { ADJUSTMENT_REASON_LABEL, adjustmentReversalBlock } from "@/lib/inventory/rules";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Stock adjustment" };

export default function AdjustmentPage({ params }: PageProps<"/inventory/adjustments/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <AdjustmentDetail params={params} />
      </Suspense>
    </div>
  );
}

async function AdjustmentDetail({ params }: { params: PageProps<"/inventory/adjustments/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [a, { currency, timezone }] = await Promise.all([getAdjustment(id), getBusinessContext()]);
  if (!a) notFound();
  const increase = !a.change.startsWith("-");
  const blocked = adjustmentReversalBlock({ reason: a.reason, reversed: Boolean(a.reversedBy), quantityChange: a.change, batchRemaining: a.batch.remaining });
  const amount = `${formatQuantity(a.change.replace(/^-/, ""))} ${a.product.unit}`;

  return (
    <>
      <DetailHeader
        back={{ href: "/inventory/adjustments", label: "All adjustments" }}
        title={a.number}
        subtitle={
          <p className="text-sm text-muted-foreground">
            {formatCalendarDate(a.day)} · {ADJUSTMENT_REASON_LABEL[a.reason]} · by {a.by}
          </p>
        }
        actions={
          <div className="flex flex-col gap-1.5 md:items-end">
            {!blocked && <ReverseAdjustment id={a.id} number={a.number} effect={increase ? `takes the ${amount} back out of batch ${a.batch.number}` : `puts the ${amount} back into batch ${a.batch.number}`} />}
            {blocked && a.reason !== "REVERSAL" && !a.reversedBy && <p className="text-xs text-muted-foreground md:max-w-xs md:text-right">{blocked}</p>}
          </div>
        }
      />

      {(a.reversedBy || a.reversalOf) && (
        <div className="flex items-start gap-3 rounded-xl border bg-background px-4 py-3 text-sm" data-testid="reversal-link">
          <Undo2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          {a.reversedBy ? (
            <p>
              Reversed by{" "}
              <Link href={`/inventory/adjustments/${a.reversedBy.id}`} className="font-medium hover:underline">
                {a.reversedBy.number}
              </Link>
              .
            </p>
          ) : (
            <p>
              Reverses{" "}
              <Link href={`/inventory/adjustments/${a.reversalOf!.id}`} className="font-medium hover:underline">
                {a.reversalOf!.number}
              </Link>
              .
            </p>
          )}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Adjustment</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList
            items={[
              {
                label: "Product",
                value: (
                  <Link href={`/inventory/products/${a.product.id}`} className="hover:underline">
                    {a.product.nameEn}
                    {a.product.sku ? ` · ${a.product.sku}` : ""}
                  </Link>
                ),
              },
              {
                label: "Batch",
                value: (
                  <Link href={`/inventory/batches/${a.batch.id}`} className="font-mono hover:underline">
                    {a.batch.number}
                  </Link>
                ),
              },
              { label: "Change", value: <span data-testid="adjustment-change"><Qty value={a.change} signed unit={a.product.unit} className="font-semibold" /></span> },
              {
                label: "Batch quantity",
                value:
                  a.before !== null && a.after !== null ? (
                    <span data-testid="adjustment-balance">
                      <Qty value={a.before} /> → <Qty value={a.after} unit={a.product.unit} />
                    </span>
                  ) : null,
              },
              { label: "Value at buying cost", value: `${increase ? "+" : "−"}${formatMoney(a.value, currency)}` },
              { label: "Reason", value: ADJUSTMENT_REASON_LABEL[a.reason] },
              { label: "Explanation", value: a.note, wide: true },
              { label: "Adjustment date", value: formatCalendarDate(a.day) },
              { label: "Recorded", value: `${formatDateTime(a.createdAt, timezone)} by ${a.by}` },
            ]}
          />
        </CardContent>
      </Card>
    </>
  );
}
