import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Plus, ShoppingCart } from "lucide-react";
import { ClearFilters, DateFilter, FilterSelect, SearchInput, SortSelect } from "@/components/list/list-controls";
import { BusinessBalanceCard, BusinessBalanceSkeleton } from "@/components/business-balance/balance-card";
import { ListCard, ListEmpty, Pagination, SortableHead } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { PurchasePaymentBadge, PurchaseStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatMoney, formatQuantity } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";
import { getSupplierFilterOptions, listPurchases, parsePurchaseListParams, type PurchaseRow } from "@/lib/purchases/queries";
import { PURCHASE_STATUS_LABEL } from "@/lib/purchases/rules";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "Purchases" };

export default function PurchasesPage({ searchParams }: PageProps<"/purchases">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Supplier purchases. Placing an order creates empty stock batches; stock is added when goods are received (GRN)."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/purchases/new">
              <Plus aria-hidden />
              New purchase
            </Link>
          </Button>
        }
      />
      {/* The business balance (T129), next to what the business buys (owner's request). */}
      <Suspense fallback={<BusinessBalanceSkeleton />}>
        <BusinessBalanceCard />
      </Suspense>
      <Suspense fallback={<ListSkeleton />}>
        <PurchaseList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function Received({ row }: { row: PurchaseRow }) {
  if (row.status === "DRAFT" || row.status === "CANCELLED") return <span className="text-muted-foreground">—</span>;
  return (
    <span className="tabular-nums">
      {formatQuantity(row.receivedQuantity)} / {formatQuantity(row.orderedQuantity)}
    </span>
  );
}

async function PurchaseList({ searchParams }: { searchParams: PageProps<"/purchases">["searchParams"] }) {
  const raw = await searchParams;
  const params = parsePurchaseListParams(raw);
  const [{ rows, total, pageCount }, suppliers, { currency, timezone }] = await Promise.all([
    listPurchases(params),
    getSupplierFilterOptions(),
    getBusinessContext(),
  ]);
  const filtered = Boolean(params.q || params.supplier || params.status || params.from || params.to);
  const sortProps = { pathname: "/purchases", searchParams: raw, sort: params.sort, dir: params.dir };
  const today = calendarDateIn(timezone);

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search purchases" placeholder="Reference, supplier invoice or supplier" />
          <FilterSelect
            param="supplier"
            label="Filter by supplier"
            options={[{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))]}
          />
          <FilterSelect
            param="status"
            label="Filter by status"
            options={[{ value: "", label: "All statuses" }, ...Object.entries(PURCHASE_STATUS_LABEL).map(([value, label]) => ({ value, label }))]}
          />
          <FilterSelect
            param="payment"
            label="Filter by payment"
            options={[
              { value: "", label: "Any payment" },
              { value: "credit", label: "Credit / unpaid" },
              { value: "partial", label: "Partially paid" },
              { value: "paid", label: "Paid" },
              { value: "already-paid", label: "Already paid (before ERP)" },
            ]}
          />
          <div className="flex items-center gap-2">
            <DateFilter param="from" label="From date" max={today} />
            <span className="text-sm text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="To date" max={today} />
          </div>
          <SortSelect
            current={`${params.sort}:${params.dir}`}
            options={[
              { value: "date:desc", label: "Newest first" },
              { value: "date:asc", label: "Oldest first" },
              { value: "total:desc", label: "Largest total" },
              { value: "reference:asc", label: "Reference (A–Z)" },
            ]}
          />
          <ClearFilters params={["q", "supplier", "status", "payment", "from", "to"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty filtered={filtered} icon={ShoppingCart} noun="purchases" createHint="Record your first supplier purchase with “New purchase”." />
      ) : (
        <>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Reference" column="reference" {...sortProps} className="pl-4" />
                  <TableHead>Supplier</TableHead>
                  <SortableHead label="Date" column="date" {...sortProps} defaultDir="desc" />
                  <TableHead className="text-right">Items</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <SortableHead label="Grand total" column="total" {...sortProps} defaultDir="desc" className="text-right" />
                  <TableHead>Status</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} data-testid="purchase-row">
                    <TableCell className="pl-4">
                      <Link href={`/purchases/${row.id}`} className="font-medium hover:underline">
                        {row.number}
                      </Link>
                      {row.supplierInvoiceRef && <span className="block text-xs text-muted-foreground">Bill {row.supplierInvoiceRef}</span>}
                    </TableCell>
                    <TableCell>{row.supplierName}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatCalendarDate(row.date)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.lines} line{row.lines === 1 ? "" : "s"}
                      <span className="block text-xs text-muted-foreground">qty {formatQuantity(row.orderedQuantity)}</span>
                    </TableCell>
                    <TableCell className="text-right">
                      <Received row={row} />
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{formatMoney(row.total, currency)}</TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <PurchaseStatusBadge status={row.status} />
                        {row.status !== "DRAFT" && row.status !== "CANCELLED" && <PurchasePaymentBadge status={row.paymentStatus} alreadyPaid={row.alreadyPaid} />}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Link href={`/purchases/${row.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Open ${row.number}`}>
                        <ChevronRight className="size-4" aria-hidden />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y lg:hidden">
            {rows.map((row) => (
              <li key={row.id}>
                <Link href={`/purchases/${row.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium">{row.number}</span>
                    <span className="truncate text-sm">{row.supplierName}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatCalendarDate(row.date)} · {row.lines} line{row.lines === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 text-sm">
                    <span className="font-medium tabular-nums">{formatMoney(row.total, currency)}</span>
                    <PurchaseStatusBadge status={row.status} />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pathname="/purchases" searchParams={raw} page={params.page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="purchases" />
    </ListCard>
  );
}
