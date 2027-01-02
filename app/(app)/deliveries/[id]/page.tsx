import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, Clock, PackageCheck, PencilLine } from "lucide-react";
import { DeliveryActions } from "@/components/deliveries/delivery-actions";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { DeliveryStatusBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDelivery } from "@/lib/deliveries/queries";
import { marginPercent } from "@/lib/deliveries/rules";
import { parseSignedFixed } from "@/lib/fixed-decimal";
import { formatCalendarDate, formatDateTime, formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { MOVEMENT_LABEL, movementKindOf } from "@/lib/inventory/rules";
import { ORDER_PAYMENT_LABEL } from "@/lib/orders/rules";

export const metadata: Metadata = { title: "Delivery" };

const METHOD_LABEL = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", CARD: "Card", CHEQUE: "Cheque", OTHER: "Other" } as const;

export default function DeliveryPage({ params }: PageProps<"/deliveries/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <DeliveryDetail params={params} />
      </Suspense>
    </div>
  );
}

const pct = (profit: string, total: string) => {
  const m = marginPercent(parseSignedFixed(profit, 2)!, parseSignedFixed(total, 2)!);
  return m === null ? "" : ` (${m.toFixed(1)}%)`;
};

async function DeliveryDetail({ params }: { params: PageProps<"/deliveries/[id]">["params"] }) {
  const { id } = await params;
  const d = await getDelivery(id);
  if (!d) notFound();
  const money = (value: string) => formatMoney(value, d.currency);
  const voided = d.status === "VOIDED";
  const paidNow = d.payments.some((p) => p.status === "POSTED");
  const pending = d.pending;

  return (
    <>
      <DetailHeader
        back={pending ? { href: "/orders", label: "Pending orders" } : { href: "/deliveries", label: "Delivery history" }}
        title={d.orderNumber ?? d.number}
        badge={d.state ? <OrderStatusBadge status={d.state} /> : <DeliveryStatusBadge status={d.status} />}
        subtitle={
          <p className="text-sm text-muted-foreground">
            <Link href={`/shops/${d.shop.id}`} className="font-medium text-foreground hover:underline">
              {d.shop.name}
            </Link>{" "}
            {d.orderNumber ? (
              <>
                · ordered {formatCalendarDate(d.orderDate ?? d.date)} · invoice <span data-testid="delivery-invoice-number">{d.number}</span>
                {d.delivered && <> · delivered {formatCalendarDate(d.delivered.on)}</>}
              </>
            ) : (
              <>· delivered {formatCalendarDate(d.date)}</>
            )}{" "}
            · recorded {formatDateTime(d.createdAt, d.timezone)} by {d.createdBy}
            {d.edited && (
              <span data-testid="delivery-edited">
                {" "}
                · edited {formatDateTime(d.edited.at, d.timezone)} by {d.edited.by} (revision {d.revision})
              </span>
            )}
          </p>
        }
        actions={
          <DeliveryActions
            id={d.id}
            number={d.number}
            orderNumber={d.orderNumber}
            pending={pending}
            voided={voided}
            canEdit={d.canEdit}
            canVoid={d.canVoid}
            voidBlockedReason={d.voidBlock}
            paidNow={paidNow}
          />
        }
      />

      {pending && (
        <div className="flex items-start gap-3 rounded-xl border border-status-warning/40 bg-status-warning/5 px-4 py-3 text-sm" data-testid="order-pending">
          <Clock className="mt-0.5 size-4 shrink-0 text-status-warning" aria-hidden />
          <div className="flex flex-col gap-0.5">
            <p className="font-medium">Pending delivery</p>
            <p className="text-muted-foreground">
              Not a sale yet: the quantities below are reserved in their batches (no stock taken), and nothing counts in sales, profit or what {d.shop.name} owes.
              When you complete the delivery, the stock is taken, the sale and its profit are recorded on the delivery date, the order joins the shop&apos;s balance
              and the money received is recorded.
            </p>
            <p className="text-muted-foreground">
              {d.shop.name} owes now (before this order): <span className="font-medium text-foreground tabular-nums" data-testid="order-shop-outstanding">{money(d.shopOutstanding ?? "0")}</span>
            </p>
          </div>
        </div>
      )}
      {d.delivered && (
        <div className="flex items-start gap-3 rounded-xl border bg-muted/30 px-4 py-3 text-sm" data-testid="order-delivered">
          <PackageCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            Delivered {formatCalendarDate(d.delivered.on)} · recorded {formatDateTime(d.delivered.at, d.timezone)} by {d.delivered.by}
          </p>
        </div>
      )}

      {d.voided && (
        <div className="flex items-start gap-3 rounded-xl border bg-muted/40 px-4 py-3 text-sm" data-testid="delivery-voided">
          <Ban className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div>
            <p className="font-medium">
              {d.orderNumber ? "Cancelled" : "Voided"} {formatDateTime(d.voided.at, d.timezone)} by {d.voided.by}
            </p>
            <p className="text-muted-foreground">Reason: {d.voided.reason}</p>
            <p className="text-muted-foreground">Every quantity was returned to its original batch and the sale was reversed; it is kept on record.</p>
          </div>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Shop</h3>
            </CardTitle>
            <CardDescription>As printed on the invoice at delivery time</CardDescription>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                { label: "Shop", value: d.shop.name },
                ...(d.orderNumber ? [{ label: "Order ID", value: <span data-testid="delivery-order">{d.orderNumber}</span> }, { label: "Invoice no.", value: d.number }] : []),
                { label: "Owner / contact", value: d.shop.ownerName },
                { label: "Phone", value: d.shop.phone },
                { label: "Address", value: d.shop.address, wide: true },
                ...(d.shop.currentName !== d.shop.name ? [{ label: "Current name", value: d.shop.currentName, wide: true }] : []),
              ]}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Invoice</h3>
            </CardTitle>
            <CardDescription>What the shop sees</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm" data-testid="delivery-invoice-totals">
              <dt className="text-muted-foreground">Products · quantity</dt>
              <dd className="text-right tabular-nums" data-testid="detail-products">
                {d.totals.products} · {formatQuantity(d.totals.quantity)}
              </dd>
              <dt className="text-muted-foreground">{pending ? "Order total" : "Invoice total"}</dt>
              <dd className="text-right text-base font-semibold tabular-nums" data-testid="detail-total">
                {money(d.totals.total)}
              </dd>
              {pending ? (
                <>
                  <dt className="text-muted-foreground">Payment</dt>
                  <dd className="text-right text-muted-foreground" data-testid="detail-payment-pending">
                    {ORDER_PAYMENT_LABEL}
                  </dd>
                </>
              ) : (
                <>
                  <dt className="text-muted-foreground">Paid</dt>
                  <dd className="text-right tabular-nums" data-testid="detail-paid">
                    {money(d.totals.paid)}
                  </dd>
                  {Number(d.totals.adjusted) > 0 && (
                    <>
                      <dt className="text-muted-foreground">Adjustments</dt>
                      <dd className="text-right tabular-nums">{money(d.totals.adjusted)}</dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">Outstanding</dt>
                  <dd className="text-right font-medium tabular-nums" data-testid="detail-outstanding">
                    {money(d.totals.outstanding)}
                  </dd>
                  <dt className="text-muted-foreground">Payment</dt>
                  <dd className="flex justify-end">{voided ? <span className="text-muted-foreground">—</span> : <PaymentStatusBadge status={d.paymentStatus} />}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Shop potential profit (estimate)</dt>
              <dd className="text-right tabular-nums" data-testid="detail-shop-profit">
                {money(d.totals.shopProfit)}
              </dd>
            </dl>
          </CardContent>
        </Card>

        <Card className="border-dashed">
          <CardHeader>
            <CardTitle>
              <h3>Cost and profit</h3>
            </CardTitle>
            <CardDescription>{pending ? "Owner only. An estimate until the order is delivered." : "Owner only. Never on the shop invoice."}</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">Sales</dt>
              <dd className="text-right tabular-nums">{money(d.totals.total)}</dd>
              <dt className="text-muted-foreground">Cost of goods (batch prices)</dt>
              <dd className="text-right tabular-nums" data-testid="detail-cogs">
                {money(d.totals.cogs)}
              </dd>
              <dt className="border-t pt-1.5 font-medium">Gross profit</dt>
              <dd className="border-t pt-1.5 text-right font-semibold tabular-nums" data-testid="detail-profit">
                {money(d.totals.profit)}
                <span className="text-xs font-normal text-muted-foreground">{pct(d.totals.profit, d.totals.total)}</span>
              </dd>
            </dl>
            {voided && <p className="mt-3 text-xs text-muted-foreground">Voided: not counted in sales or profit.</p>}
          </CardContent>
        </Card>
      </div>

      <Card className="gap-0 py-0">
        <CardHeader className="border-b py-4">
          <CardTitle>
            <h3>Batch allocations</h3>
          </CardTitle>
          <CardDescription>
            One line per batch: each keeps its own buying price, so cost and profit are exact (never averaged). {formatQuantity(d.totals.quantity)} units in total.
          </CardDescription>
        </CardHeader>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Product</TableHead>
                <TableHead>Batch</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Buying price</TableHead>
                <TableHead className="text-right">Selling price</TableHead>
                <TableHead className="hidden text-right 2xl:table-cell">Retail price</TableHead>
                <TableHead className="text-right">Line total</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="pr-4 text-right 2xl:pr-2">Gross profit</TableHead>
                <TableHead className="hidden pr-4 text-right 2xl:table-cell">Shop margin</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.lines.map((l) => (
                <TableRow key={l.id} data-testid="allocation-row">
                  <TableCell className="pl-4">
                    <span className="block font-medium">{l.nameEn}</span>
                    <span className="block text-xs text-muted-foreground">
                      {l.nameSi && (
                        <span lang="si" className="mr-1">
                          {l.nameSi}
                        </span>
                      )}
                      {l.sku}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Link href={`/inventory/batches/${l.batch.id}`} className="font-mono text-sm hover:underline" data-testid="alloc-batch">
                      {l.batch.number}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {l.batch.supplier} ·{" "}
                      <Link href={`/purchases/${l.batch.purchase.id}`} className="hover:underline">
                        {l.batch.purchase.purchaseNumber}
                      </Link>
                    </span>
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums" data-testid="alloc-qty">
                    {formatQuantity(l.quantity)} {l.unit}
                  </TableCell>
                  <TableCell className="text-right tabular-nums" data-testid="alloc-unit-cost">
                    {formatUnitPrice(l.unitCost)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className="block" data-testid="alloc-price">
                      {formatUnitPrice(l.distributorPrice)}
                    </span>
                    <span className="block text-xs text-muted-foreground 2xl:hidden">retail {formatUnitPrice(l.retailPrice)}</span>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums 2xl:table-cell">{formatUnitPrice(l.retailPrice)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums" data-testid="alloc-total">
                    {money(l.lineTotal)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums" data-testid="alloc-cost">
                    {money(l.lineCost)}
                  </TableCell>
                  <TableCell className="pr-4 text-right whitespace-nowrap tabular-nums 2xl:pr-2" data-testid="alloc-profit">
                    {money(l.profit)}
                    <span className="block text-xs text-muted-foreground">{pct(l.profit, l.lineTotal).trim()}</span>
                  </TableCell>
                  <TableCell className="hidden pr-4 text-right tabular-nums 2xl:table-cell">{money(l.shopProfit)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="pl-4 font-medium" colSpan={5}>
                  Total
                </TableCell>
                <TableCell className="hidden 2xl:table-cell" />
                <TableCell className="text-right font-semibold tabular-nums">{money(d.totals.total)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(d.totals.cogs)}</TableCell>
                <TableCell className="pr-4 text-right font-semibold tabular-nums 2xl:pr-2">{money(d.totals.profit)}</TableCell>
                <TableCell className="hidden pr-4 text-right tabular-nums 2xl:table-cell">{money(d.totals.shopProfit)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Payments</h3>
            </CardTitle>
            <CardDescription>Money received against this invoice</CardDescription>
          </CardHeader>
          <CardContent>
            {pending ? (
              <p className="text-sm text-muted-foreground">Money is received when the order is delivered (Complete delivery).</p>
            ) : d.payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payment yet. The full invoice total is outstanding.</p>
            ) : (
              <ul className="divide-y" data-testid="delivery-payments">
                {d.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
                    <div className="flex flex-col">
                      <span className="font-medium">{p.number}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatCalendarDate(p.date)} · {METHOD_LABEL[p.method]}
                        {p.reference ? ` · ${p.reference}` : ""}
                      </span>
                    </div>
                    <div className="flex flex-col items-end">
                      <span className={p.status === "VOIDED" ? "text-muted-foreground line-through tabular-nums" : "font-medium tabular-nums"}>{money(p.amount)}</span>
                      {p.status === "VOIDED" && <span className="text-xs text-muted-foreground">Voided</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Stock movements</h3>
            </CardTitle>
            <CardDescription>
              {pending
                ? "Nothing taken yet: the quantities above are reserved in their batches and taken when the delivery is completed"
                : "Taken out of the chosen batches, and returned to the same batches when the invoice is edited or voided"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y" data-testid="delivery-movements">
              {d.movements.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0" data-testid="delivery-movement">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium">{MOVEMENT_LABEL[movementKindOf(m.type, m.change)]}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {m.product} · <span className="font-mono">{m.batch}</span> · {formatCalendarDate(m.day)}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end">
                    <span className="font-medium tabular-nums">
                      {Number(m.change) > 0 ? "+" : "−"}
                      {formatQuantity(m.change.replace("-", ""))}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">{formatQuantity(m.after)} left in batch</span>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      {d.history.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Edit history</h3>
            </CardTitle>
            <CardDescription>Every change to this invoice: same number, a new revision each time. The stock movements above show what moved.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="divide-y" data-testid="delivery-history">
              {d.history.map((h) => (
                <li key={h.id} className="flex flex-col gap-1 py-2 text-sm first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4" data-testid="delivery-history-entry">
                  <div className="flex min-w-0 items-start gap-2">
                    <PencilLine className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="flex min-w-0 flex-col">
                      <span className="font-medium">
                        Revision {h.fromRevision} → {h.toRevision} · {formatDateTime(h.at, d.timezone)} by {h.by}
                      </span>
                      <span className="text-muted-foreground">Reason: {h.reason}</span>
                      {(h.shopBefore !== h.shopAfter || h.dateBefore !== h.dateAfter) && (
                        <span className="text-xs text-muted-foreground">
                          {h.shopBefore !== h.shopAfter && <>Shop {h.shopBefore} → {h.shopAfter}. </>}
                          {h.dateBefore !== h.dateAfter && h.dateBefore && h.dateAfter && <>Date {formatCalendarDate(h.dateBefore)} → {formatCalendarDate(h.dateAfter)}.</>}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 tabular-nums sm:text-right" data-testid="delivery-history-total">
                    {h.totalBefore ? money(h.totalBefore) : "—"} → {h.totalAfter ? money(h.totalAfter) : "—"}
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      {(d.invoiceNote || d.internalNotes) && (
        <Card>
          <CardContent>
            <DetailList
              items={[
                { label: "Note on the invoice", value: d.invoiceNote, wide: true },
                { label: "Internal note (owner only)", value: d.internalNotes, wide: true },
              ]}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}
