import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Layers, X } from "lucide-react";
import { Qty } from "@/components/inventory/parts";
import { ClearFilters, DateFilter, FilterSelect, SearchInput, SortSelect } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { BatchStateBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatMoney, formatUnitPrice } from "@/lib/format";
import { getFilterNames, listBatches, parseBatchListParams } from "@/lib/inventory/queries";
import { PAGE_SIZE, listHref } from "@/lib/list-params";
import { getSupplierFilterOptions } from "@/lib/purchases/queries";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "Batches" };

export default function BatchesPage({ searchParams }: PageProps<"/inventory/batches">) {
  return (
    <>
      <PageIntro description="Every stock batch with its supplier, purchase, GRNs, quantities and buying price. One batch per purchase line; batches are never merged." />
      <Suspense fallback={<ListSkeleton />}>
        <BatchList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function BatchList({ searchParams }: { searchParams: PageProps<"/inventory/batches">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseBatchListParams(raw);
  const [{ rows, total, pageCount, page }, suppliers, { currency, timezone }, names] = await Promise.all([
    listBatches(params),
    getSupplierFilterOptions(),
    getBusinessContext(),
    getFilterNames({ product: params.product }),
  ]);
  const filtered = Boolean(params.q || params.supplier || params.product || params.state || params.from || params.to);
  const today = calendarDateIn(timezone);

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search batches" placeholder="Batch, product, code, purchase or GRN number" />
          <FilterSelect
            param="supplier"
            label="Filter by supplier"
            options={[{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))]}
          />
          <FilterSelect
            param="state"
            label="Filter by batch status"
            options={[
              { value: "", label: "All batches" },
              { value: "in_stock", label: "In stock" },
              { value: "depleted", label: "Depleted" },
              { value: "pending", label: "Awaiting receipt" },
              { value: "voided", label: "Voided" },
            ]}
          />
          <div className="flex items-center gap-2">
            <DateFilter param="from" label="Received from" max={today} />
            <span className="text-sm text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="Received to" max={today} />
          </div>
          <SortSelect
            current={`${params.sort}:${params.dir}`}
            options={[
              { value: "received:desc", label: "Newest received first" },
              { value: "received:asc", label: "Oldest received first" },
              { value: "number:asc", label: "Batch number" },
              { value: "remaining:desc", label: "Most remaining first" },
            ]}
          />
          {params.product && names.product && (
            <Link
              href={listHref("/inventory/batches", raw, { product: null })}
              className="inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-sm hover:bg-muted"
              aria-label={`Remove product filter ${names.product}`}
            >
              Product: {names.product}
              <X className="size-3.5" aria-hidden />
            </Link>
          )}
          <ClearFilters params={["q", "supplier", "state", "from", "to", "product"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty filtered={filtered} icon={Layers} noun="batches" createHint="Batches are created when a purchase order is placed, and filled when its goods are received." />
      ) : (
        <>
          <div className="hidden overflow-x-auto lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Batch</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Supplier</TableHead>
                  <TableHead>Purchase · GRN</TableHead>
                  <TableHead>Received</TableHead>
                  <TableHead className="text-right">Original</TableHead>
                  <TableHead className="text-right">Remaining</TableHead>
                  <TableHead className="text-right">Buying price</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden w-10 2xl:table-cell">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((b) => (
                  <TableRow key={b.id} data-testid="batch-row">
                    <TableCell className="pl-4">
                      <Link href={`/inventory/batches/${b.id}`} className="font-mono text-sm font-medium hover:underline">
                        {b.number}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-52">
                      <Link href={`/inventory/products/${b.product.id}`} className="block truncate hover:underline">
                        {b.product.nameEn}
                      </Link>
                      {b.product.sku && <span className="block font-mono text-xs text-muted-foreground">{b.product.sku}</span>}
                      <span className="block truncate text-xs text-muted-foreground 2xl:hidden">{b.supplier.name}</span>
                    </TableCell>
                    <TableCell className="hidden max-w-40 truncate 2xl:table-cell">{b.supplier.name}</TableCell>
                    <TableCell>
                      <Link href={`/purchases/${b.purchase.id}`} className="block text-sm hover:underline">
                        {b.purchase.number}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {b.grns.length === 0
                          ? "No GRN yet"
                          : b.grns.map((g) => (
                              <Link key={g.id} href={`/grn/${g.id}`} className="block hover:text-foreground hover:underline">
                                {g.number}
                              </Link>
                            ))}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{b.receivedAt ? formatCalendarDate(calendarDateIn(timezone, new Date(b.receivedAt))) : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="text-right">
                      <Qty value={b.initial} />
                    </TableCell>
                    <TableCell className="text-right font-medium" data-testid="batch-remaining">
                      <Qty value={b.remaining} unit={b.product.unit} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums" data-testid="batch-cost">
                      {formatUnitPrice(b.unitCost)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(b.value, currency)}</TableCell>
                    <TableCell>
                      <BatchStateBadge state={b.state} />
                    </TableCell>
                    <TableCell className="hidden 2xl:table-cell">
                      <Link href={`/inventory/batches/${b.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Open batch ${b.number}`}>
                        <ChevronRight className="size-4" aria-hidden />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y lg:hidden">
            {rows.map((b) => (
              <li key={b.id}>
                <Link href={`/inventory/batches/${b.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted/50" data-testid="batch-row-mobile">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-mono text-sm font-medium">{b.number}</span>
                    <span className="truncate text-sm">{b.product.nameEn}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {b.supplier.name} · {b.purchase.number} · @ {formatUnitPrice(b.unitCost)}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1 text-sm">
                    <Qty value={b.remaining} unit={b.product.unit} className="font-medium" />
                    <BatchStateBadge state={b.state} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pathname="/inventory/batches" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="batches" />
    </ListCard>
  );
}
