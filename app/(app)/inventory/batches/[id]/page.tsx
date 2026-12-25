import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, ClipboardCheck, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { BatchPricesDialog } from "@/components/inventory/batch-prices-dialog";
import { MovementTable, Qty } from "@/components/inventory/parts";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { BatchStateBadge, GrnStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatDateTime, formatMoney, formatUnitPrice } from "@/lib/format";
import { getBatch } from "@/lib/inventory/queries";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Batch" };

export default function BatchPage({ params }: PageProps<"/inventory/batches/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <BatchDetail params={params} />
    </Suspense>
  );
}

async function BatchDetail({ params }: { params: PageProps<"/inventory/batches/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [batch, { currency, timezone }] = await Promise.all([getBatch(id), getBusinessContext()]);
  if (!batch) notFound();
  const unit = batch.product.unit;
  const reconciled = Number(batch.ledgerTotal) === Number(batch.remaining);
  const adjustable = batch.state === "IN_STOCK" || batch.state === "DEPLETED";

  return (
    <div className="flex flex-col gap-6">
      <DetailHeader
        back={{ href: "/inventory/batches", label: "All batches" }}
        title={<span className="font-mono">{batch.number}</span>}
        badge={<BatchStateBadge state={batch.state} />}
        subtitle={
          <p className="text-sm text-muted-foreground">
            <Link href={`/inventory/products/${batch.product.id}`} className="hover:underline">
              {batch.product.nameEn}
            </Link>{" "}
            · {batch.supplier.name} ·{" "}
            <Link href={`/purchases/${batch.purchase.id}`} className="hover:underline">
              {batch.purchase.number}
            </Link>
          </p>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {batch.state !== "VOIDED" && <BatchPricesDialog batchId={batch.id} batchNumber={batch.number} selling={batch.recommendedPrice} retail={batch.retailPrice} unit={unit} />}
            {adjustable && (
              <Button asChild className="h-9 px-3">
                <Link href={`/inventory/adjustments/new?product=${batch.product.id}&batch=${batch.id}`}>
                  <SlidersHorizontal aria-hidden />
                  Adjust this batch
                </Link>
              </Button>
            )}
          </div>
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>
              <h2>Batch details</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                { label: "Batch reference", value: <span className="font-mono">{batch.number}</span> },
                { label: "Status", value: <BatchStateBadge state={batch.state} /> },
                {
                  label: "Product",
                  value: (
                    <span>
                      {batch.product.nameEn}
                      {batch.product.nameSi && (
                        <span className="text-muted-foreground" lang="si">
                          {" "}
                          · {batch.product.nameSi}
                        </span>
                      )}
                      {batch.product.sku && <span className="text-muted-foreground"> · {batch.product.sku}</span>}
                    </span>
                  ),
                },
                { label: "Supplier", value: <Link href={`/suppliers/${batch.supplier.id}`} className="hover:underline">{batch.supplier.name}</Link> },
                {
                  label: "Purchase",
                  value: (
                    <span>
                      <Link href={`/purchases/${batch.purchase.id}`} className="hover:underline">
                        {batch.purchase.number}
                      </Link>{" "}
                      <span className="text-muted-foreground">· {formatCalendarDate(batch.purchase.date)}</span>
                    </span>
                  ),
                },
                {
                  label: "GRN",
                  value:
                    batch.grns.length === 0
                      ? "Not received yet"
                      : batch.grns.map((g, i) => (
                          <span key={g.id}>
                            {i > 0 && ", "}
                            <Link href={`/grn/${g.id}`} className="hover:underline">
                              {g.number}
                            </Link>
                          </span>
                        )),
                },
                { label: "First received", value: batch.receivedAt ? formatDateTime(batch.receivedAt, timezone) : null },
                { label: "Created", value: formatDateTime(batch.createdAt, timezone) },
              ]}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Quantities and cost</h2>
            </CardTitle>
            <CardDescription>Buying price is owner-only. Selling and shop retail prices are what deliveries from this batch start with.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="flex flex-col gap-2.5 text-sm" data-testid="batch-figures">
              {(
                [
                  ["ordered", "Ordered", <Qty key="o" value={batch.ordered} unit={unit} />],
                  ["received", "Received (GRNs)", <Qty key="r" value={batch.received} unit={unit} />],
                  ["accepted", "Accepted into stock", <Qty key="a" value={batch.initial} unit={unit} />],
                  ["remaining", "Remaining", <Qty key="m" value={batch.remaining} unit={unit} className="font-semibold" />],
                  ["cost", "Buying price", <span key="c" className="tabular-nums">{formatUnitPrice(batch.unitCost)} / {unit}</span>],
                  ["recommended", "Selling price", <span key="p" className="tabular-nums">{formatUnitPrice(batch.recommendedPrice)} / {unit}</span>],
                  [
                    "retail",
                    "Shop retail price",
                    <span key="rt" className="tabular-nums">
                      {batch.retailPrice ? `${formatUnitPrice(batch.retailPrice)} / ${unit}` : "Not set"}
                    </span>,
                  ],
                  ["value", "Remaining value", <span key="v" className="font-semibold tabular-nums">{formatMoney(batch.value, currency)}</span>],
                ] as const
              ).map(([key, label, value]) => (
                <div key={key} className="flex items-baseline justify-between gap-3" data-testid={`batch-${key}`}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="text-right">{value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Receipts</h2>
          </CardTitle>
          <CardDescription>Each GRN that received goods into this batch. Damaged and rejected goods never became stock.</CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          {batch.receipts.length === 0 ? (
            <EmptyState icon={ClipboardCheck} title="Nothing received yet" description="Stock is added to this batch when its purchase is received with a GRN." compact />
          ) : (
            <div className="overflow-x-auto">
              <Table data-testid="batch-receipts">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">GRN</TableHead>
                    <TableHead>Received</TableHead>
                    <TableHead className="text-right">Received qty</TableHead>
                    <TableHead className="text-right">Damaged</TableHead>
                    <TableHead className="text-right">Rejected</TableHead>
                    <TableHead className="text-right">Accepted</TableHead>
                    <TableHead className="pr-4">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.receipts.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="pl-4">
                        <Link href={`/grn/${r.grnId}`} className="font-medium hover:underline">
                          {r.grnNumber}
                        </Link>
                        {r.note && <span className="block max-w-64 text-xs text-muted-foreground">{r.note}</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatDateTime(r.receivedAt, timezone)}
                        <span className="block text-xs text-muted-foreground">by {r.receivedBy}</span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Qty value={r.received} />
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        <Qty value={r.damaged} />
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        <Qty value={r.rejected} />
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        <Qty value={r.accepted} unit={unit} />
                      </TableCell>
                      <TableCell className="pr-4">
                        <GrnStatusBadge status={r.grnStatus} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Movement history</h2>
          </CardTitle>
          <CardDescription>Every change to this batch, oldest first. Entries are never edited or deleted; corrections are new entries.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 px-0">
          <MovementTable rows={batch.movements} timezone={timezone} show={{ product: false, batch: false }} empty="No stock has moved in or out of this batch yet." />
          {batch.movements.length > 0 && (
            <p className="flex items-center gap-2 px-6 text-xs text-muted-foreground" data-testid="batch-ledger-check">
              {reconciled ? (
                <CheckCircle2 className="size-3.5 text-status-good" aria-hidden />
              ) : (
                <TriangleAlert className="size-3.5 text-status-critical" aria-hidden />
              )}
              Movements total <Qty value={batch.ledgerTotal} unit={unit} />
              {reconciled ? ", matching the remaining quantity." : `, but the batch shows ${batch.remaining}. Check recent changes.`}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
