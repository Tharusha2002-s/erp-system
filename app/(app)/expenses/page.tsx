import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Receipt, Tags } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { RecordStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { listExpenseCategories, listExpenses, parseExpenseListParams, periodOf } from "@/lib/finance/queries";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { METHODS } from "@/lib/finance/validation";
import { formatCalendarDate, formatMoney } from "@/lib/format";
import { PAGE_SIZE } from "@/lib/list-params";

export const metadata: Metadata = { title: "Expenses" };

export default function ExpensesPage({ searchParams }: PageProps<"/expenses">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Operating costs of the business (transport, rent, salaries...). Each one is a money-out entry in the cashbook. Stock purchases are never expenses."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="h-9 px-4">
              <Link href="/expenses/categories">
                <Tags aria-hidden />
                Categories
              </Link>
            </Button>
            <Button asChild className="h-9 px-4">
              <Link href="/expenses/new">New expense</Link>
            </Button>
          </div>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/expenses">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseExpenseListParams(raw);
  const [{ rows, total, pageCount, page, sum, byCategory }, categories, { currency }, { today }] = await Promise.all([listExpenses(params), listExpenseCategories(), getBusinessContext(), periodOf({})]);
  const filtered = Boolean(params.q || params.category || params.method || params.status || params.from || params.to);
  return (
    <>
      <div className="flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm">
        <p data-testid="expenses-sum">
          Total {filtered ? "(matching)" : ""}: <span className="font-semibold tabular-nums">{formatMoney(sum, currency)}</span> <span className="text-muted-foreground">(voided expenses not counted)</span>
        </p>
        {byCategory.length > 0 && (
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-muted-foreground" data-testid="expenses-by-category">
            {byCategory.map((c) => (
              <li key={c.id}>
                {c.name}: <span className="font-medium text-foreground tabular-nums">{formatMoney(c.amount, currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ListCard
        toolbar={
          <>
            <SearchInput label="Search expenses" placeholder="Reference, description, payee" />
            <FilterSelect param="category" label="Filter by category" options={[{ value: "", label: "All categories" }, ...categories.map((c) => ({ value: c.id, label: c.isActive ? c.name : `${c.name} (inactive)` }))]} />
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
              <DateFilter param="from" label="From" max={today} />
              <span className="text-sm text-muted-foreground" aria-hidden>
                –
              </span>
              <DateFilter param="to" label="To" max={today} />
            </div>
            <ClearFilters params={["q", "category", "method", "status", "from", "to"]} />
          </>
        }
      >
        {rows.length === 0 ? (
          <ListEmpty filtered={filtered} icon={Receipt} noun="expenses" createHint={categories.length === 0 ? "Add expense categories first (Categories), then record expenses." : "Record a business cost with “New expense”."} />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Reference</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="pr-4">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((e) => (
                  <TableRow key={e.id} data-testid="expense-row">
                    <TableCell className="pl-4">
                      <Link href={`/expenses/${e.id}`} className="font-medium hover:underline">
                        {e.number}
                      </Link>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{formatCalendarDate(e.date)}</TableCell>
                    <TableCell>{e.category.name}</TableCell>
                    <TableCell className="max-w-72 text-sm">
                      {e.description}
                      {e.payee && <span className="block text-xs text-muted-foreground">to {e.payee}</span>}
                    </TableCell>
                    <TableCell className="text-sm">{PAYMENT_METHOD_LABEL[e.method]}</TableCell>
                    <TableCell className="text-right font-medium">
                      <Money value={e.amount} currency={currency} className={e.status === "VOIDED" ? "text-muted-foreground line-through" : ""} />
                    </TableCell>
                    <TableCell className="pr-4">
                      <RecordStatusBadge status={e.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pagination pathname="/expenses" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="expenses" />
      </ListCard>
    </>
  );
}
