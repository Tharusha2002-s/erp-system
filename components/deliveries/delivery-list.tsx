import Link from "next/link";
import { ChevronRight, FileText, PencilLine, Printer, Truck, X } from "lucide-react";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { DeliveryStatusBadge, OrderStatusBadge, PaymentStatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { getDeliveryFilterNames, listDeliveredProductOptions, listDeliveries, listShopFilterOptions, parseDeliveryListParams } from "@/lib/deliveries/queries";
import { formatCalendarDate, formatMoney, formatQuantity } from "@/lib/format";
import { PAGE_SIZE, type RawSearchParams, listHref } from "@/lib/list-params";

/**
 * The delivery list (/deliveries: what went out) and the invoice register
 * (/invoices: what each shop owes) read the same table: a delivery IS its
 * invoice. Both show real database values only.
 */
export async function DeliveryList({ raw, mode }: { raw: RawSearchParams; mode: "deliveries" | "invoices" }) {
  const pathname = mode === "deliveries" ? "/deliveries" : "/invoices";
  const params = parseDeliveryListParams(raw);
  const [{ rows, total, pageCount, page }, shops, products, names, { currency }] = await Promise.all([
    listDeliveries(params),
    listShopFilterOptions(),
    mode === "invoices" ? listDeliveredProductOptions() : Promise.resolve([]),
    getDeliveryFilterNames(params),
    getBusinessContext(),
  ]);
  const filtered = Boolean(params.q || params.shop || params.product || params.stage || params.status || params.payment || params.from || params.to);
  const money = (value: string) => formatMoney(value, currency);

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label={mode === "deliveries" ? "Search deliveries" : "Search invoices"} placeholder="Invoice, order or shop" />
          <FilterSelect
            param="shop"
            label="Filter by shop"
            options={[{ value: "", label: "All shops" }, ...shops.map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))]}
          />
          {mode === "invoices" && (
            <FilterSelect
              param="product"
              label="Filter by product"
              options={[{ value: "", label: "All products" }, ...products.map((p) => ({ value: p.id, label: p.sku ? `${p.nameEn} (${p.sku})` : p.nameEn }))]}
            />
          )}
          <FilterSelect
            param="stage"
            label="Filter by delivery stage"
            options={[
              { value: "", label: "Delivered and pending" },
              { value: "delivered", label: "Delivered" },
              { value: "pending", label: "Pending delivery" },
            ]}
          />
          <FilterSelect
            param="status"
            label="Filter by delivery status"
            options={[
              { value: "", label: "All statuses" },
              { value: "POSTED", label: "Valid" },
              { value: "VOIDED", label: "Voided / cancelled" },
            ]}
          />
          <FilterSelect
            param="payment"
            label="Filter by payment status"
            options={[
              { value: "", label: "Any payment" },
              { value: "UNPAID", label: "Unpaid" },
              { value: "PARTIALLY_PAID", label: "Partially paid" },
              { value: "PAID", label: "Paid" },
            ]}
          />
          <div className="flex items-center gap-2">
            <DateFilter param="from" label="Delivered from" />
            <span className="text-sm text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="Delivered to" />
          </div>
          <ClearFilters params={["q", "shop", "product", "stage", "status", "payment", "from", "to"]} />
          {names.product && mode === "deliveries" && (
            <Link href={listHref(pathname, raw, { product: null, page: null })} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs" aria-label={`Remove product filter ${names.product}`}>
              Product: {names.product}
              <X className="size-3" aria-hidden />
            </Link>
          )}
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty
          filtered={filtered}
          icon={mode === "deliveries" ? Truck : FileText}
          noun={mode === "deliveries" ? "deliveries" : "invoices"}
          createHint="Collect an order from a shop; its invoice is created with it and it is delivered from Pending orders."
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Invoice</TableHead>
                  <TableHead>Shop</TableHead>
                  <TableHead>Date</TableHead>
                  {mode === "deliveries" ? (
                    <>
                      <TableHead className="text-right">Products</TableHead>
                      <TableHead className="text-right">Quantity</TableHead>
                      <TableHead className="text-right">Invoice total</TableHead>
                    </>
                  ) : (
                    <>
                      <TableHead className="text-right">Invoice total</TableHead>
                      <TableHead className="text-right">Paid</TableHead>
                      <TableHead className="text-right">Outstanding</TableHead>
                    </>
                  )}
                  <TableHead>Payment</TableHead>
                  <TableHead>Delivery</TableHead>
                  <TableHead className="w-28">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} data-testid="delivery-row">
                    <TableCell className="pl-4">
                      <Link href={`/deliveries/${row.id}`} className="font-medium hover:underline">
                        {row.number}
                      </Link>
                      {row.orderNumber && <span className="block text-xs text-muted-foreground">{row.orderNumber}</span>}
                    </TableCell>
                    <TableCell className="max-w-56">
                      <Link href={`/shops/${row.shop.id}`} className="block truncate hover:underline">
                        {row.shop.name}
                      </Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatCalendarDate(row.date)}</TableCell>
                    {mode === "deliveries" ? (
                      <>
                        <TableCell className="text-right tabular-nums">{row.products}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatQuantity(row.quantity)}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums" data-testid="delivery-row-total">
                          {money(row.total)}
                        </TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell className="text-right font-medium tabular-nums" data-testid="delivery-row-total">
                          {money(row.total)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{money(row.paid)}</TableCell>
                        <TableCell className="text-right tabular-nums" data-testid="delivery-row-outstanding">
                          {money(row.outstanding)}
                        </TableCell>
                      </>
                    )}
                    <TableCell>
                      {row.status === "VOIDED" || row.fulfilment === "PENDING_DELIVERY" ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : (
                        <PaymentStatusBadge status={row.paymentStatus} />
                      )}
                    </TableCell>
                    <TableCell>
                      {row.status === "POSTED" && row.fulfilment === "PENDING_DELIVERY" ? <OrderStatusBadge status="PENDING_DELIVERY" /> : <DeliveryStatusBadge status={row.status} />}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        {row.status === "POSTED" && (
                          <Link
                            href={`/deliveries/${row.id}/edit`}
                            className="flex size-8 items-center justify-center rounded-lg hover:bg-muted"
                            aria-label={`Edit ${row.number}`}
                            title={row.fulfilment === "PENDING_DELIVERY" ? "Edit order" : "Edit invoice"}
                          >
                            <PencilLine className="size-4" aria-hidden />
                          </Link>
                        )}
                        <Link
                          href={`/deliveries/${row.id}/receipt`}
                          className="flex size-8 items-center justify-center rounded-lg hover:bg-muted"
                          aria-label={`Print receipt ${row.number}`}
                          title="Print receipt"
                        >
                          <Printer className="size-4" aria-hidden />
                        </Link>
                        <Link href={`/deliveries/${row.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Open ${row.number}`}>
                          <ChevronRight className="size-4" aria-hidden />
                        </Link>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y lg:hidden">
            {rows.map((row) => (
              <li key={row.id} data-testid="delivery-row-mobile">
                <Link href={`/deliveries/${row.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium">{row.number}</span>
                    <span className="truncate text-sm">{row.shop.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatCalendarDate(row.date)} · {row.products} product{row.products === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 text-sm">
                    <span className="font-medium tabular-nums">{money(row.total)}</span>
                    {row.status === "VOIDED" ? (
                      <DeliveryStatusBadge status="VOIDED" />
                    ) : row.fulfilment === "PENDING_DELIVERY" ? (
                      <OrderStatusBadge status="PENDING_DELIVERY" />
                    ) : (
                      <PaymentStatusBadge status={row.paymentStatus} />
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pathname={pathname} searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun={mode === "deliveries" ? "deliveries" : "invoices"} />
    </ListCard>
  );
}
