import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, ClipboardCheck } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { PurchaseActions } from "@/components/purchases/purchase-actions";
import { GrnStatusBadge, PurchasePaymentBadge, PurchaseStatusBadge, RecordStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatDateTime, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { isUuid } from "@/lib/master-data/validation";
import { getPurchase } from "@/lib/purchases/queries";
import { canCancel, canEditDetails, canEditLines, canMarkAlreadyPaid, canPlaceOrder, canReceive, canUndoAlreadyPaid } from "@/lib/purchases/rules";

export const metadata: Metadata = { title: "Purchase" };

const METHOD: Record<string, string> = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", CARD: "Card", CHEQUE: "Cheque", OTHER: "Other" };
const BATCH: Record<string, string> = { PENDING_RECEIPT: "Awaiting GRN", ACTIVE: "In stock", VOIDED: "Voided" };

export default function PurchasePage({ params }: PageProps<"/purchases/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <PurchaseDetail params={params} />
      </Suspense>
    </div>
  );
}

async function PurchaseDetail({ params }: { params: PageProps<"/purchases/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [purchase, business] = await Promise.all([getPurchase(id), getBusinessContext()]);
  if (!purchase) notFound();
  const { currency } = business;
  const money = (value: string) => formatMoney(value, currency);
  const lineEdit = canEditLines(purchase.facts);
  const edit = lineEdit.allowed ? lineEdit : canEditDetails(purchase.facts);
  const committed = purchase.status !== "DRAFT" && purchase.status !== "CANCELLED";

  return (
    <>
      <DetailHeader
        back={{ href: "/purchases", label: "All purchases" }}
        title={purchase.number}
        badge={
          <span className="flex flex-wrap gap-1.5">
            <PurchaseStatusBadge status={purchase.status} />
            {committed && <PurchasePaymentBadge status={purchase.paymentStatus} alreadyPaid={Number(purchase.paidBefore) > 0} />}
          </span>
        }
        subtitle={
          <p className="text-sm text-muted-foreground">
            {purchase.supplier.name} · {formatCalendarDate(purchase.date)}
            {purchase.supplierInvoiceRef ? ` · Supplier bill ${purchase.supplierInvoiceRef}` : ""}
          </p>
        }
        actions={
          <PurchaseActions
            id={purchase.id}
            number={purchase.number}
            total={purchase.total}
            cancelled={purchase.status === "CANCELLED"}
            edit={edit}
            placeOrder={canPlaceOrder(purchase.facts)}
            cancel={canCancel(purchase.facts)}
            receive={canReceive(purchase.facts)}
            markAlreadyPaid={canMarkAlreadyPaid({ status: purchase.status, outstanding: purchase.outstanding })}
            undoAlreadyPaid={canUndoAlreadyPaid({ status: purchase.status, paidBefore: purchase.paidBefore })}
            outstanding={purchase.outstanding}
            paidBefore={purchase.paidBefore}
          />
        }
      />

      {purchase.cancellation && (
        <div className="flex items-start gap-3 rounded-xl border bg-background px-4 py-3 text-sm" data-testid="cancellation">
          <Ban className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            <span className="font-medium">Cancelled</span> on {formatDateTime(purchase.cancellation.at)} by {purchase.cancellation.by}.{" "}
            <span className="text-muted-foreground">Reason: {purchase.cancellation.reason}</span>
          </p>
        </div>
      )}

      {/* Print-only document header */}
      <div className="hidden print:block">
        <p className="text-lg font-semibold">{business.businessName ?? "Purchase"}</p>
        <p className="text-sm">
          Purchase {purchase.number} · {formatCalendarDate(purchase.date)} · Status: {purchase.status.replace("_", " ").toLowerCase()}
        </p>
      </div>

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
                { label: "Purchase reference", value: purchase.number },
                { label: "Purchase date", value: formatCalendarDate(purchase.date) },
                { label: "Supplier invoice / reference", value: purchase.supplierInvoiceRef },
                { label: "Status", value: <PurchaseStatusBadge status={purchase.status} /> },
                { label: "Notes", value: purchase.notes, wide: true },
                { label: "Created", value: `${formatDateTime(purchase.createdAt)} by ${purchase.createdBy}` },
                { label: "Last updated", value: formatDateTime(purchase.updatedAt) },
              ]}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Supplier</h3>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <Link href={`/suppliers/${purchase.supplier.id}`} className="font-medium hover:underline print:no-underline">
              {purchase.supplier.name}
            </Link>
            <DetailList
              items={[
                { label: "Contact", value: purchase.supplier.contactPerson },
                { label: "Phone", value: purchase.supplier.phone },
                { label: "Email", value: purchase.supplier.email },
                { label: "Address", value: purchase.supplier.address, wide: true },
              ]}
            />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h3>Products</h3>
          </CardTitle>
          <CardDescription>Names, codes and prices as recorded on this purchase.</CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          <div className="overflow-x-auto">
            <Table data-testid="purchase-detail-lines">
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Product</TableHead>
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Buying price</TableHead>
                  <TableHead className="text-right">Shop retail price</TableHead>
                  <TableHead className="pr-4 text-right">Line total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {purchase.lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell className="pl-4">
                      <span className="block font-medium">{line.nameEn}</span>
                      {line.nameSi && (
                        <span className="block text-sm text-muted-foreground" lang="si">
                          {line.nameSi}
                        </span>
                      )}
                      <span className="block text-xs text-muted-foreground">
                        {[line.sku, line.batch ? `Batch ${line.batch.batchNumber} (${BATCH[line.batch.status] ?? line.batch.status})` : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums">
                      {formatQuantity(line.quantity)} {line.unitSymbol}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums">
                      {formatQuantity(line.receivedQuantity)} {line.unitSymbol}
                      {Number(line.closedQuantity) > 0 && (
                        <span className="block text-xs text-muted-foreground">{formatQuantity(line.closedQuantity)} closed short</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatUnitPrice(line.unitCost)}</TableCell>
                    <TableCell className="text-right tabular-nums" data-testid="purchase-line-retail">
                      {line.recommendedRetailPrice ? formatUnitPrice(line.recommendedRetailPrice) : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell className="pr-4 text-right font-medium tabular-nums">{money(line.lineTotal)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={5} className="pl-4 text-right">
                    Subtotal
                  </TableCell>
                  <TableCell className="pr-4 text-right tabular-nums">{money(purchase.total)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell colSpan={5} className="pl-4 text-right font-semibold">
                    Grand total
                  </TableCell>
                  <TableCell className="pr-4 text-right font-semibold tabular-nums" data-testid="purchase-total">
                    {money(purchase.total)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        </CardContent>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Payments</h3>
            </CardTitle>
            <CardDescription>Payable = total − payments − already paid − supplier adjustments</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <DetailList
              items={[
                { label: "Grand total", value: money(purchase.total) },
                { label: "Paid", value: <span data-testid="purchase-paid">{money(purchase.paid)}</span> },
                ...(Number(purchase.paidBefore) > 0
                  ? [
                      {
                        label: "Already paid (before the ERP)",
                        value: (
                          <span className="flex flex-col items-start" data-testid="purchase-paid-before">
                            {money(purchase.paidBefore)}
                            <span className="text-xs font-normal text-muted-foreground">Paid outside the ERP. No cash payment recorded.</span>
                          </span>
                        ),
                      },
                    ]
                  : []),
                ...(Number(purchase.adjusted) > 0 ? [{ label: "Supplier adjustments", value: money(purchase.adjusted) }] : []),
                {
                  label: "Outstanding payable",
                  value: (
                    <span className="font-semibold" data-testid="purchase-outstanding">
                      {committed ? money(purchase.outstanding) : "Not payable (" + (purchase.status === "DRAFT" ? "draft" : "cancelled") + ")"}
                    </span>
                  ),
                },
              ]}
            />
            {purchase.payments.length > 0 && (
              <ul className="divide-y border-t" data-testid="purchase-payments">
                {purchase.payments.map((payment) => (
                  <li key={payment.id} className="flex items-center justify-between gap-3 py-2.5 last:pb-0">
                    <span className="flex flex-col">
                      <span className="text-sm font-medium">{payment.number}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatCalendarDate(payment.date)} · {METHOD[payment.method] ?? payment.method}
                        {payment.reference ? ` · ${payment.reference}` : ""}
                      </span>
                    </span>
                    <span className="flex flex-col items-end gap-1">
                      <span className="text-sm font-medium tabular-nums">{money(payment.amount)}</span>
                      <RecordStatusBadge status={payment.status} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="print:hidden">
          <CardHeader>
            <CardTitle>
              <h3>Goods received (GRN)</h3>
            </CardTitle>
            <CardDescription>Stock is added only when goods are received.</CardDescription>
          </CardHeader>
          <CardContent>
            {purchase.grns.length === 0 ? (
              <EmptyState
                icon={ClipboardCheck}
                title="No GRNs yet"
                description={
                  purchase.status === "DRAFT"
                    ? "Place the order first. Goods are then received with a GRN."
                    : purchase.status === "CANCELLED"
                      ? "This purchase was cancelled."
                      : "Use “Receive goods” when the delivery arrives."
                }
                compact
              />
            ) : (
              <ul className="divide-y" data-testid="purchase-grns">
                {purchase.grns.map((grn) => (
                  <li key={grn.id} className="flex items-center justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0">
                    <span className="flex flex-col">
                      <Link href={`/grn/${grn.id}`} className="font-medium hover:underline">
                        {grn.number ?? "Draft GRN"}
                      </Link>
                      <span className="text-xs text-muted-foreground">{formatDateTime(grn.receivedAt)}</span>
                    </span>
                    <GrnStatusBadge status={grn.status} />
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
