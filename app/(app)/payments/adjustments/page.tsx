import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Scale } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { listShopFilterOptions } from "@/lib/deliveries/queries";
import { listShopAdjustments, parseAdjustmentListParams, periodOf } from "@/lib/finance/queries";
import { ADJUSTMENT_TYPE_LABEL } from "@/lib/finance/rules";
import { formatCalendarDate } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";

export const metadata: Metadata = { title: "Balance adjustments" };

export default function AdjustmentsPage({ searchParams }: PageProps<"/payments/adjustments">) {
  return (
    <>
      <PageIntro
        description="Manual increases and reductions of shop balances: discounts, bad-debt write-offs and corrections. They are never cash and never change an invoice."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/payments/adjustments/new">Adjust a balance</Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/payments/adjustments">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseAdjustmentListParams(raw);
  const [{ rows, total, pageCount, page }, shops, { currency }, { today }] = await Promise.all([listShopAdjustments(params), listShopFilterOptions(), getBusinessContext(), periodOf({})]);
  const filtered = Boolean(params.q || params.shop || params.type || params.direction || params.from || params.to);
  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search adjustments" placeholder="Reference, shop or reason" />
          <FilterSelect param="shop" label="Filter by shop" options={[{ value: "", label: "All shops" }, ...shops.map((s) => ({ value: s.id, label: s.name }))]} />
          <FilterSelect
            param="type"
            label="Filter by type"
            options={[{ value: "", label: "All types" }, ...(["DISCOUNT", "BAD_DEBT_WRITE_OFF", "CORRECTION", "OTHER", "OPENING_BALANCE", "REVERSAL"] as const).map((t) => ({ value: t, label: ADJUSTMENT_TYPE_LABEL[t] }))]}
          />
          <FilterSelect
            param="direction"
            label="Filter by direction"
            options={[
              { value: "", label: "Increases and reductions" },
              { value: "REDUCTION", label: "Reductions" },
              { value: "INCREASE", label: "Increases" },
            ]}
          />
          <div className="flex items-center gap-2">
            <DateFilter param="from" label="From" max={today} />
            <span className="text-sm text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="To" max={today} />
          </div>
          <ClearFilters params={["q", "shop", "type", "direction", "from", "to"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty filtered={filtered} icon={Scale} noun="adjustments" createHint="Reduce or increase a shop's balance with “Adjust a balance”." />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Reference</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Shop</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Change</TableHead>
                <TableHead className="text-right">Balance before → after</TableHead>
                <TableHead className="pr-4">Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((a) => (
                <TableRow key={a.id} data-testid="adjustment-row">
                  <TableCell className="pl-4">
                    <Link href={`/payments/adjustments/${a.id}`} className="font-medium hover:underline">
                      {a.number}
                    </Link>
                    {a.reversedBy && <span className="block text-xs text-muted-foreground">reversed by {a.reversedBy.number}</span>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatCalendarDate(a.date)}</TableCell>
                  <TableCell>
                    <Link href={`/payments/shops/${a.shop.id}`} className="hover:underline">
                      {a.shop.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-sm">
                    {ADJUSTMENT_TYPE_LABEL[a.type]}
                    {a.reversalOf && <span className="block text-xs text-muted-foreground">of {a.reversalOf.number}</span>}
                  </TableCell>
                  <TableCell className="text-right font-medium whitespace-nowrap tabular-nums" data-testid="adjustment-change">
                    {a.direction === "INCREASE" ? "+" : "−"}
                    <Money value={a.amount} currency={currency} />
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Money value={a.before} currency={currency} /> → <Money value={a.after} currency={currency} className="font-medium" />
                  </TableCell>
                  <TableCell className="max-w-64 pr-4 text-sm">{a.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Pagination pathname="/payments/adjustments" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="adjustments" />
    </ListCard>
  );
}
