import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Plus, SlidersHorizontal } from "lucide-react";
import { Qty } from "@/components/inventory/parts";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { listAdjustments, parseAdjustmentListParams } from "@/lib/inventory/queries";
import { ADJUSTMENT_REASON_LABEL } from "@/lib/inventory/rules";
import { PAGE_SIZE } from "@/lib/list-params";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "Stock adjustments" };

export default function AdjustmentsPage({ searchParams }: PageProps<"/inventory/adjustments">) {
  return (
    <>
      <PageIntro
        description="Manual stock corrections with their reasons. Each one changes a single batch and is recorded in the movement history; mistakes are reversed, never edited."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/inventory/adjustments/new">
              <Plus aria-hidden />
              New adjustment
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <AdjustmentList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function AdjustmentList({ searchParams }: { searchParams: PageProps<"/inventory/adjustments">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseAdjustmentListParams(raw);
  const [{ rows, total, pageCount, page }, { currency, timezone }] = await Promise.all([listAdjustments(params), getBusinessContext()]);
  const filtered = Boolean(params.q || params.reason || params.direction || params.from || params.to);
  const today = calendarDateIn(timezone);

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search adjustments" placeholder="Adjustment number, product, batch or explanation" />
          <FilterSelect
            param="direction"
            label="Filter by direction"
            options={[
              { value: "", label: "Increases and decreases" },
              { value: "increase", label: "Increases" },
              { value: "decrease", label: "Decreases" },
            ]}
          />
          <FilterSelect
            param="reason"
            label="Filter by reason"
            options={[{ value: "", label: "All reasons" }, ...Object.entries(ADJUSTMENT_REASON_LABEL).map(([value, label]) => ({ value, label }))]}
          />
          <div className="flex items-center gap-2">
            <DateFilter param="from" label="Adjusted from" max={today} />
            <span className="text-sm text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="Adjusted to" max={today} />
          </div>
          <ClearFilters params={["q", "direction", "reason", "from", "to"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty filtered={filtered} icon={SlidersHorizontal} noun="adjustments" createHint="Record damaged, expired or miscounted stock with “New adjustment”." />
      ) : (
        <>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Adjustment</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Product · batch</TableHead>
                  <TableHead className="text-right">Change</TableHead>
                  <TableHead className="text-right">Value (cost)</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((a) => (
                  <TableRow key={a.id} data-testid="adjustment-row">
                    <TableCell className="pl-4">
                      <Link href={`/inventory/adjustments/${a.id}`} className="font-medium hover:underline">
                        {a.number}
                      </Link>
                      {a.reversedBy && <span className="block text-xs text-muted-foreground">Reversed by {a.reversedBy.number}</span>}
                      {a.reversalOf && <span className="block text-xs text-muted-foreground">Reverses {a.reversalOf.number}</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatCalendarDate(a.day)}</TableCell>
                    <TableCell className="max-w-64">
                      <span className="block truncate">{a.product.nameEn}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{a.batch.number}</span>
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <Qty value={a.change} signed unit={a.product.unit} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(a.value, currency)}</TableCell>
                    <TableCell className="max-w-64">
                      <span className="block">{ADJUSTMENT_REASON_LABEL[a.reason]}</span>
                      <span className="block truncate text-xs text-muted-foreground">{a.note}</span>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{a.by}</TableCell>
                    <TableCell>
                      <Link href={`/inventory/adjustments/${a.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Open ${a.number}`}>
                        <ChevronRight className="size-4" aria-hidden />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y lg:hidden">
            {rows.map((a) => (
              <li key={a.id}>
                <Link href={`/inventory/adjustments/${a.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">{a.number}</span>
                    <span className="truncate text-sm">{a.product.nameEn}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {a.batch.number} · {ADJUSTMENT_REASON_LABEL[a.reason]} · {formatCalendarDate(a.day)}
                    </span>
                  </span>
                  <Qty value={a.change} signed unit={a.product.unit} className="shrink-0 text-sm font-medium" />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pathname="/inventory/adjustments" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="adjustments" />
    </ListCard>
  );
}
