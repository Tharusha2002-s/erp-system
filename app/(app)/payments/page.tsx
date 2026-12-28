import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Banknote, HandCoins, Receipt, Scale } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { StatTile } from "@/components/inventory/parts";
import { DateFilter } from "@/components/list/list-controls";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { periodOf } from "@/lib/finance/queries";
import { getFinanceOverview } from "@/lib/finance/reports";
import { formatCalendarDate, formatCount, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Payments" };

export default function PaymentsOverviewPage({ searchParams }: PageProps<"/payments">) {
  return (
    <>
      <PageIntro
        description="Money owed and paid: shop balances and collections, supplier balances and payments, expenses, and profit. Every figure is calculated from the records."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild className="h-9 px-4">
              <Link href="/payments/collect">Record shop payment</Link>
            </Button>
            <Button asChild variant="outline" className="h-9 px-4">
              <Link href="/payments/pay-supplier">Pay a supplier</Link>
            </Button>
          </div>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <Overview searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function Line({ label, value, currency, testId, strong, hint }: { label: string; value: string; currency: string; testId?: string; strong?: boolean; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className={strong ? "font-medium" : "text-muted-foreground"}>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </dt>
      <dd className={strong ? "text-base font-semibold" : ""}>
        <Money value={value} currency={currency} testId={testId} />
      </dd>
    </div>
  );
}

async function Overview({ searchParams }: { searchParams: PageProps<"/payments">["searchParams"] }) {
  const period = await periodOf(await searchParams);
  const [o, { currency }] = await Promise.all([getFinanceOverview(period), getBusinessContext()]);
  const r = o.receivables;
  const s = o.summary;
  const periodLabel = `${formatCalendarDate(period.from)} – ${formatCalendarDate(period.to)}`;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm print:hidden">
        <span className="font-medium">Period</span>
        <span className="text-muted-foreground" data-testid="finance-period">
          {periodLabel}
        </span>
        <span className="ml-auto flex items-center gap-2">
          <DateFilter param="from" label="From" max={period.today} />
          <span className="text-muted-foreground" aria-hidden>
            –
          </span>
          <DateFilter param="to" label="To" max={period.today} />
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile testId="fin-receivable" label="Shops owe (now)" value={formatMoney(r.outstanding, currency)} detail={`${formatCount(r.shopsOwing)} shop${r.shopsOwing === 1 ? "" : "s"} with a balance`} icon={HandCoins} href="/payments/receivables?status=outstanding" />
        <StatTile testId="fin-collections" label="Collected from shops" value={formatMoney(r.collections, currency)} detail={`${formatCount(r.collectionsCount)} payment${r.collectionsCount === 1 ? "" : "s"} in the period (cash, not sales)`} icon={ArrowDownLeft} href="/payments/received" />
        <StatTile testId="fin-payable" label="We owe suppliers (now)" value={formatMoney(o.payables.outstanding, currency)} detail={`${formatCount(o.payables.suppliersOwed)} supplier${o.payables.suppliersOwed === 1 ? "" : "s"}`} icon={Scale} href="/payments/payables?status=outstanding" />
        <StatTile testId="fin-net-profit" label="Net profit (period)" value={formatMoney(s.netProfit, currency)} detail={`Gross profit ${formatMoney(s.grossProfit, currency)} − discounts, write-offs and expenses`} icon={Banknote} href="/reports?report=profit-loss" />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Shop receivables</h3>
            </CardTitle>
            <CardDescription>Balances now; collections and adjustments in the period</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y text-sm" data-testid="fin-receivables">
              <Line label="Total outstanding (all shops)" value={r.outstanding} currency={currency} testId="fin-r-outstanding" strong />
              <Line label={`Unpaid invoices (${r.unpaid.count})`} value={r.unpaid.outstanding} currency={currency} testId="fin-r-unpaid" hint="Outstanding on invoices with nothing paid" />
              <Line label={`Partially paid invoices (${r.partial.count})`} value={r.partial.outstanding} currency={currency} testId="fin-r-partial" hint="Still outstanding on them" />
              <Line label={`Fully paid invoices (${r.paid.count})`} value={r.paid.total} currency={currency} testId="fin-r-paid" hint="Their invoice total" />
              <Line label="Collections (period)" value={r.collections} currency={currency} testId="fin-r-collections" />
              <Line label="Balance reductions (period)" value={r.reductions} currency={currency} testId="fin-r-reductions" hint="Discounts, write-offs, corrections; not cash" />
              <Line label="Balance increases (period)" value={r.increases} currency={currency} testId="fin-r-increases" />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Supplier payables</h3>
            </CardTitle>
            <CardDescription>Balances now; payments in the period</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y text-sm" data-testid="fin-payables">
              <Line label="Total outstanding (all suppliers)" value={o.payables.outstanding} currency={currency} testId="fin-p-outstanding" strong />
              <Line label={`Unpaid purchases (${o.payables.unpaid.count})`} value={o.payables.unpaid.outstanding} currency={currency} testId="fin-p-unpaid" />
              <Line label={`Partially paid purchases (${o.payables.partial.count})`} value={o.payables.partial.outstanding} currency={currency} testId="fin-p-partial" />
              <Line label="Paid to suppliers (period)" value={o.payables.payments} currency={currency} testId="fin-p-payments" />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Profit (period)</h3>
            </CardTitle>
            <CardDescription>Invoiced sales and batch cost of what was delivered; not cash</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y text-sm" data-testid="fin-profit">
              <Line label={`Sales (${s.invoices} invoice${s.invoices === 1 ? "" : "s"})`} value={s.sales} currency={currency} testId="fin-sales" />
              <Line label="Cost of goods sold (batch prices)" value={s.cogs} currency={currency} testId="fin-cogs" />
              <Line label="Gross profit" value={s.grossProfit} currency={currency} testId="fin-gross" strong />
              <Line label="Discounts given" value={s.discounts} currency={currency} testId="fin-discounts" />
              <Line label="Bad debts written off" value={s.badDebts} currency={currency} testId="fin-bad-debts" />
              <Line label="Operating expenses" value={s.expenses} currency={currency} testId="fin-expenses" />
              <Line label="Net profit" value={s.netProfit} currency={currency} testId="fin-net" strong />
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Cash flow (period)</h3>
            </CardTitle>
            <CardDescription>What actually came in and went out (cashbook)</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y text-sm" data-testid="fin-cash">
              <Line label="Money in" value={s.cashIn} currency={currency} testId="fin-cash-in" />
              <Line label="Money out" value={s.cashOut} currency={currency} testId="fin-cash-out" />
              <Line label="Net cash" value={s.netCash} currency={currency} testId="fin-cash-net" strong />
              <Line label="Purchases recorded" value={s.purchases} currency={currency} testId="fin-purchases" hint="Bought on credit or paid; not cash by itself" />
              <Line label="Supplier payments" value={s.supplierPayments} currency={currency} />
              <Line label="Expenses paid" value={o.expenses.total} currency={currency} />
            </dl>
            <div className="mt-4 flex flex-wrap gap-3 text-sm">
              <Link href={`/reports/view?report=cashbook&period=custom&from=${period.from}&to=${period.to}`} className="inline-flex items-center gap-1 font-medium hover:underline">
                <ArrowUpRight className="size-4" aria-hidden />
                Cashbook report
              </Link>
              <Link href="/expenses" className="inline-flex items-center gap-1 font-medium hover:underline">
                <Receipt className="size-4" aria-hidden />
                Expenses
              </Link>
              <Link href={`/reports?from=${period.from}&to=${period.to}`} className="inline-flex items-center gap-1 font-medium hover:underline">
                Reports →
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      {o.expenses.byCategory.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h3>Expenses by category (period)</h3>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-8 text-sm sm:grid-cols-2" data-testid="fin-expense-categories">
              {o.expenses.byCategory.map((c) => (
                <Line key={c.name} label={c.name} value={c.amount} currency={currency} />
              ))}
            </dl>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
