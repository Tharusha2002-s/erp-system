import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { HandCoins } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { FilterSelect, SearchInput, SortSelect } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { ActiveBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { listReceivables, parseReceivablesParams } from "@/lib/finance/queries";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";

export const metadata: Metadata = { title: "Shop balances" };

export default function ReceivablesPage({ searchParams }: PageProps<"/payments/receivables">) {
  return (
    <>
      <PageIntro
        description="What every shop owes: invoices − payments + balance increases − balance reductions, calculated from the records."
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

async function List({ searchParams }: { searchParams: PageProps<"/payments/receivables">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseReceivablesParams(raw);
  const [{ rows, total, pageCount, totalOutstanding, shopsOwing }, { currency }] = await Promise.all([listReceivables(params), getBusinessContext()]);
  const filtered = Boolean(params.q || params.status);
  return (
    <>
      <p className="text-sm" data-testid="receivables-total">
        Total outstanding: <span className="font-semibold tabular-nums">{formatMoney(totalOutstanding, currency)}</span>{" "}
        <span className="text-muted-foreground">
          across {shopsOwing} shop{shopsOwing === 1 ? "" : "s"}
        </span>
      </p>
      <ListCard
        toolbar={
          <>
            <SearchInput label="Search shops" placeholder="Shop, owner, town or phone" />
            <FilterSelect
              param="status"
              label="Filter by balance"
              options={[
                { value: "", label: "All shops" },
                { value: "outstanding", label: "Owing money" },
                { value: "settled", label: "Fully paid" },
              ]}
            />
            <SortSelect
              current={params.sort}
              options={[
                { value: "outstanding", label: "Highest balance first" },
                { value: "name", label: "Name (A–Z)" },
                { value: "last", label: "Latest payment first" },
              ]}
            />
          </>
        }
      >
        {rows.length === 0 ? (
          <ListEmpty filtered={filtered} icon={HandCoins} noun="shops" createHint="Shops appear here once they exist; balances come from their invoices and payments." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Shop</TableHead>
                  <TableHead className="text-right">Invoiced</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Increases</TableHead>
                  <TableHead className="text-right">Reductions</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead className="text-right">Open</TableHead>
                  <TableHead>Last payment</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} data-testid="receivable-row">
                    <TableCell className="pl-4">
                      <Link href={`/payments/shops/${r.id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        {r.city}
                        {!r.isActive && <ActiveBadge active={false} />}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={r.invoiced} currency={currency} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={r.paid} currency={currency} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={r.increases} currency={currency} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={r.reductions} currency={currency} />
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      <Money value={r.outstanding} currency={currency} testId="receivable-outstanding" />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.openItems}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.lastPayment ? formatCalendarDate(r.lastPayment) : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="pr-4">
                      <div className="flex justify-end gap-1 whitespace-nowrap">
                        {Number(r.outstanding) > 0 && (
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/payments/collect?shop=${r.id}`}>Record payment</Link>
                          </Button>
                        )}
                        <Button asChild size="sm" variant="ghost">
                          <Link href={`/payments/adjustments/new?shop=${r.id}`} aria-label={`Adjust outstanding balance of ${r.name}`}>
                            Adjust
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pagination pathname="/payments/receivables" searchParams={raw} page={params.page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="shops" />
      </ListCard>
    </>
  );
}
