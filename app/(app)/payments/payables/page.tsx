import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Scale } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { FilterSelect, SearchInput, SortSelect } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { listPayables, parseReceivablesParams } from "@/lib/finance/queries";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";

export const metadata: Metadata = { title: "Supplier balances" };

export default function PayablesPage({ searchParams }: PageProps<"/payments/payables">) {
  return (
    <>
      <PageIntro
        description="What is owed to each supplier: ordered or received purchases − payments − supplier credits. Purchases and GRNs never pay anything by themselves."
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

async function List({ searchParams }: { searchParams: PageProps<"/payments/payables">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseReceivablesParams(raw);
  const [{ rows, total, pageCount, totalOutstanding, suppliersOwed }, { currency }] = await Promise.all([listPayables(params), getBusinessContext()]);
  return (
    <>
      <p className="text-sm" data-testid="payables-total">
        Total owed to suppliers: <span className="font-semibold tabular-nums">{formatMoney(totalOutstanding, currency)}</span>{" "}
        <span className="text-muted-foreground">
          to {suppliersOwed} supplier{suppliersOwed === 1 ? "" : "s"}
        </span>
      </p>
      <ListCard
        toolbar={
          <>
            <SearchInput label="Search suppliers" placeholder="Supplier, contact or phone" />
            <FilterSelect
              param="status"
              label="Filter by balance"
              options={[
                { value: "", label: "All suppliers" },
                { value: "outstanding", label: "Owed money" },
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
          <ListEmpty filtered={Boolean(params.q || params.status)} icon={Scale} noun="suppliers" createHint="Balances come from purchases and supplier payments." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Supplier</TableHead>
                  <TableHead className="text-right">Purchases</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Credits</TableHead>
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
                  <TableRow key={r.id} data-testid="payable-row">
                    <TableCell className="pl-4">
                      <Link href={`/payments/suppliers/${r.id}`} className="font-medium hover:underline">
                        {r.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={r.purchased} currency={currency} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={r.paid} currency={currency} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money value={r.adjusted} currency={currency} />
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      <Money value={r.outstanding} currency={currency} testId="payable-outstanding" />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.openPurchases}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.lastPayment ? formatCalendarDate(r.lastPayment) : <span className="text-muted-foreground">—</span>}</TableCell>
                    <TableCell className="pr-4 text-right">
                      {Number(r.outstanding) > 0 && (
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/payments/pay-supplier?supplier=${r.id}`}>Pay</Link>
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pagination pathname="/payments/payables" searchParams={raw} page={params.page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="suppliers" />
      </ListCard>
    </>
  );
}
