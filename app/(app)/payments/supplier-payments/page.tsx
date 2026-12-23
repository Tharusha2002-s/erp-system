import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Printer } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { RecordStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { listSupplierPayments, parsePaymentListParams, periodOf } from "@/lib/finance/queries";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { METHODS } from "@/lib/finance/validation";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";
import { getSupplierFilterOptions } from "@/lib/purchases/queries";

export const metadata: Metadata = { title: "Supplier payments" };

export default function SupplierPaymentsPage({ searchParams }: PageProps<"/payments/supplier-payments">) {
  return (
    <>
      <PageIntro
        description="Payments made to suppliers. Each settles one or more purchases; it is never a new purchase or an expense."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/payments/pay-supplier">Pay a supplier</Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/payments/supplier-payments">["searchParams"] }) {
  const raw = await searchParams;
  const params = parsePaymentListParams(raw);
  const [{ rows, total, pageCount, page, sum }, suppliers, { currency }, { today }] = await Promise.all([listSupplierPayments(params), getSupplierFilterOptions(), getBusinessContext(), periodOf({})]);
  const filtered = Boolean(params.q || params.supplier || params.method || params.status || params.from || params.to);
  return (
    <>
      <p className="text-sm" data-testid="supplier-payments-sum">
        Paid {filtered ? "(matching)" : "in total"}: <span className="font-semibold tabular-nums">{formatMoney(sum, currency)}</span> <span className="text-muted-foreground">(voided payments not counted)</span>
      </p>
      <ListCard
        toolbar={
          <>
            <SearchInput label="Search supplier payments" placeholder="Voucher, reference, supplier or purchase number" />
            <FilterSelect param="supplier" label="Filter by supplier" options={[{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]} />
            <FilterSelect param="method" label="Filter by method" options={[{ value: "", label: "Any method" }, ...METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))]} />
            <div className="flex items-center gap-2">
              <DateFilter param="from" label="Paid from" max={today} />
              <span className="text-sm text-muted-foreground" aria-hidden>
                –
              </span>
              <DateFilter param="to" label="Paid to" max={today} />
            </div>
            <ClearFilters params={["q", "supplier", "method", "status", "from", "to"]} />
          </>
        }
      >
        {rows.length === 0 ? (
          <ListEmpty filtered={filtered} icon={ArrowUpRight} noun="supplier payments" createHint="Pay what you owe with “Pay a supplier”." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Voucher</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Supplier</TableHead>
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
                  <TableRow key={r.id} data-testid="supplier-payment-row">
                    <TableCell className="pl-4">
                      <Link href={`/payments/supplier-payments/${r.id}`} className="font-medium hover:underline">
                        {r.number}
                      </Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatCalendarDate(r.date)}</TableCell>
                    <TableCell>
                      <Link href={`/payments/suppliers/${r.supplier.id}`} className="hover:underline">
                        {r.supplier.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-xs">{r.items.join(", ")}</TableCell>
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
                      <Link href={`/payments/supplier-payments/${r.id}/voucher`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Print voucher ${r.number}`}>
                        <Printer className="size-4" aria-hidden />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pagination pathname="/payments/supplier-payments" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="payments" />
      </ListCard>
    </>
  );
}
