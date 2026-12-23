import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownLeft, Printer } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { RecordStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { listShopFilterOptions } from "@/lib/deliveries/queries";
import { listShopPayments, parsePaymentListParams, periodOf } from "@/lib/finance/queries";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { METHODS } from "@/lib/finance/validation";
import { formatCalendarDate, formatDateTime, formatMoney } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";

export const metadata: Metadata = { title: "Shop payments" };

export default function ShopPaymentsPage({ searchParams }: PageProps<"/payments/received">) {
  return (
    <>
      <PageIntro
        description="Every payment received from shops: what it paid and how. A payment is cash collected, never a new sale."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/payments/collect">Record shop payment</Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/payments/received">["searchParams"] }) {
  const raw = await searchParams;
  const params = parsePaymentListParams(raw);
  const [{ rows, total, pageCount, page, sum }, shops, { currency, timezone }, { today }] = await Promise.all([listShopPayments(params), listShopFilterOptions(), getBusinessContext(), periodOf({})]);
  const filtered = Boolean(params.q || params.shop || params.method || params.status || params.from || params.to);
  return (
    <>
      <p className="text-sm" data-testid="payments-sum">
        Received {filtered ? "(matching)" : "in total"}: <span className="font-semibold tabular-nums">{formatMoney(sum, currency)}</span> <span className="text-muted-foreground">(voided payments not counted)</span>
      </p>
      <ListCard
        toolbar={
          <>
            <SearchInput label="Search payments" placeholder="Receipt, reference, shop or invoice number" />
            <FilterSelect param="shop" label="Filter by shop" options={[{ value: "", label: "All shops" }, ...shops.map((s) => ({ value: s.id, label: s.name }))]} />
            <FilterSelect param="method" label="Filter by method" options={[{ value: "", label: "Any method" }, ...METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))]} />
            <FilterSelect
              param="status"
              label="Filter by status"
              options={[
                { value: "", label: "All statuses" },
                { value: "POSTED", label: "Recorded" },
                { value: "VOIDED", label: "Voided" },
              ]}
            />
            <div className="flex items-center gap-2">
              <DateFilter param="from" label="Paid from" max={today} />
              <span className="text-sm text-muted-foreground" aria-hidden>
                –
              </span>
              <DateFilter param="to" label="Paid to" max={today} />
            </div>
            <ClearFilters params={["q", "shop", "method", "status", "from", "to"]} />
          </>
        }
      >
        {rows.length === 0 ? (
          <ListEmpty filtered={filtered} icon={ArrowDownLeft} noun="payments" createHint="Record what a shop pays with “Record shop payment”." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Receipt</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Shop</TableHead>
                  <TableHead>For</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Print</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} data-testid="payment-row">
                    <TableCell className="pl-4">
                      <Link href={`/payments/received/${r.id}`} className="font-medium hover:underline">
                        {r.number}
                      </Link>
                      <span className="block text-xs text-muted-foreground">recorded {formatDateTime(r.createdAt, timezone)}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatCalendarDate(r.date)}</TableCell>
                    <TableCell>
                      <Link href={`/payments/shops/${r.shop.id}`} className="hover:underline">
                        {r.shop.name}
                      </Link>
                    </TableCell>
                    <TableCell className="max-w-56 text-xs">{r.items.join(", ")}</TableCell>
                    <TableCell className="text-sm">
                      {PAYMENT_METHOD_LABEL[r.method]}
                      {r.reference && <span className="block text-xs text-muted-foreground">{r.reference}</span>}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <Money value={r.amount} currency={currency} className={r.status === "VOIDED" ? "text-muted-foreground line-through" : ""} />
                    </TableCell>
                    <TableCell>
                      <RecordStatusBadge status={r.status} />
                    </TableCell>
                    <TableCell className="pr-4">
                      <Link href={`/payments/received/${r.id}/receipt`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Print receipt ${r.number}`}>
                        <Printer className="size-4" aria-hidden />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pagination pathname="/payments/received" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="payments" />
      </ListCard>
    </>
  );
}
