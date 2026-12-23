import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, Undo2 } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ReasonDialog } from "@/components/finance/reason-dialog";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { reverseManualCashEntry } from "@/lib/finance/other-actions";
import { listCashbook, parseCashbookParams, periodOf } from "@/lib/finance/queries";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { METHODS } from "@/lib/finance/validation";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";

export const metadata: Metadata = { title: "Cashbook" };

const TYPE_LABEL = {
  CUSTOMER_PAYMENT: "Shop payment",
  SUPPLIER_PAYMENT: "Supplier payment",
  EXPENSE: "Expense",
  OPENING_BALANCE: "Opening balance",
  OWNER_CONTRIBUTION: "Owner contribution",
  OWNER_DRAWING: "Owner drawing",
  REVERSAL: "Reversal",
} as const;

export default function CashbookPage({ searchParams }: PageProps<"/payments/cashbook">) {
  return (
    <>
      <PageIntro
        description="Every real movement of money: shop payments in, supplier payments and expenses out, with a running balance. Invoices, purchases and balance adjustments are not cash and never appear here."
        actions={
          <Button asChild variant="outline" className="h-9 px-4">
            <Link href="/payments/cashbook/new">Manual entry</Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/payments/cashbook">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseCashbookParams(raw);
  const [book, { currency }, { today }] = await Promise.all([listCashbook(params), getBusinessContext(), periodOf({})]);
  const filtered = Boolean(params.q || params.direction || params.type || params.method || params.from || params.to);
  return (
    <>
      <dl className="grid gap-3 rounded-xl border bg-card p-4 text-sm sm:grid-cols-4" data-testid="cashbook-summary">
        <div>
          <dt className="text-xs text-muted-foreground">{params.from ? `Balance before ${formatCalendarDate(params.from)}` : "Starting balance"}</dt>
          <dd className="font-medium">
            <Money value={params.from ? book.opening : "0"} currency={currency} testId="cash-opening" />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Money in {filtered ? "(matching)" : ""}</dt>
          <dd className="font-medium">
            <Money value={book.moneyIn} currency={currency} testId="cash-in" />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Money out {filtered ? "(matching)" : ""}</dt>
          <dd className="font-medium">
            <Money value={book.moneyOut} currency={currency} testId="cash-out" />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{params.to ? `Balance at ${formatCalendarDate(params.to)}` : "Balance now"}</dt>
          <dd className="text-lg font-semibold">
            <Money value={book.closing} currency={currency} testId="cash-closing" />
          </dd>
        </div>
        {!book.hasOpening && <p className="text-xs text-muted-foreground sm:col-span-4">No opening balance recorded: balances start from zero at the first entry. Add one with “Manual entry”.</p>}
      </dl>
      <ListCard
        toolbar={
          <>
            <SearchInput label="Search cashbook" placeholder="Description, receipt or voucher number" />
            <FilterSelect
              param="direction"
              label="Filter by direction"
              options={[
                { value: "", label: "In and out" },
                { value: "IN", label: "Money in" },
                { value: "OUT", label: "Money out" },
              ]}
            />
            <FilterSelect param="type" label="Filter by type" options={[{ value: "", label: "All types" }, ...Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))]} />
            <FilterSelect param="method" label="Filter by method" options={[{ value: "", label: "Any method" }, ...METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABEL[m] }))]} />
            <div className="flex items-center gap-2">
              <DateFilter param="from" label="From" max={today} />
              <span className="text-sm text-muted-foreground" aria-hidden>
                –
              </span>
              <DateFilter param="to" label="To" max={today} />
            </div>
            <ClearFilters params={["q", "direction", "type", "method", "from", "to"]} />
          </>
        }
      >
        {book.rows.length === 0 ? (
          <ListEmpty filtered={filtered} icon={BookOpen} noun="cashbook entries" createHint="Entries appear when payments and expenses are recorded." />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Date</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Money in</TableHead>
                  <TableHead className="text-right">Money out</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {book.rows.map((r) => (
                  <TableRow key={r.id} data-testid="cash-row">
                    <TableCell className="pl-4 whitespace-nowrap">{formatCalendarDate(r.date)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {r.reference ? (
                        <Link href={r.reference.href} className="font-medium hover:underline">
                          {r.reference.label}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm whitespace-nowrap" data-testid="cash-type">
                      {TYPE_LABEL[r.type]}
                      {r.party && <span className="block text-xs text-muted-foreground">{r.party.href ? <Link href={r.party.href} className="hover:underline">{r.party.label}</Link> : r.party.label}</span>}
                    </TableCell>
                    <TableCell className="max-w-72 text-sm">{r.description}</TableCell>
                    <TableCell className="text-sm">{PAYMENT_METHOD_LABEL[r.method]}</TableCell>
                    <TableCell className="text-right tabular-nums" data-testid="cash-in-cell">
                      {r.direction === "IN" ? formatMoney(r.amount, currency) : ""}
                    </TableCell>
                    <TableCell className="text-right tabular-nums" data-testid="cash-out-cell">
                      {r.direction === "OUT" ? formatMoney(r.amount, currency) : ""}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      <Money value={r.balance} currency={currency} testId="cash-balance" />
                    </TableCell>
                    <TableCell className="pr-4">
                      {r.manual && !r.reversed && (
                        <ReasonDialog
                          id={r.id}
                          action={reverseManualCashEntry}
                          trigger="Reverse"
                          icon={<Undo2 aria-hidden />}
                          title="Reverse this entry?"
                          description="A reversal with the opposite direction is added. The original stays in the cashbook."
                          confirmLabel="Reverse entry"
                          destructive={false}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pagination pathname="/payments/cashbook" searchParams={raw} page={params.page} pageCount={book.pageCount} total={book.total} pageSize={PAGE_SIZE} noun="entries" />
      </ListCard>
    </>
  );
}
