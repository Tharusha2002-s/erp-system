import { type ReactNode, Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Banknote, Boxes, HandCoins, Landmark, PiggyBank, Receipt, ShoppingCart, TrendingUp, Truck, Wallet } from "lucide-react";
import { StatTile } from "@/components/inventory/parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { BarList, StockStatusBar } from "@/components/reports/bar-list";
import { ColumnChart } from "@/components/reports/column-chart";
import { PeriodPicker } from "@/components/reports/report-controls";
import { Card } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { formatCount, formatMoney } from "@/lib/format";
import type { RawSearchParams } from "@/lib/list-params";
import { getAnalytics } from "@/lib/reports/analytics";
import { REPORT_CATEGORIES } from "@/lib/reports/catalog";
import { legacyReportHref, periodQuery } from "@/lib/reports/links";
import { resolvePeriod } from "@/lib/reports/period";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "Reports" };

export default function ReportsPage({ searchParams }: PageProps<"/reports">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Reports & analytics from the records: invoiced sales, collections, purchases, stock, balances and batch-based profit. Internal: shows costs and profit."
        actions={
          <Link href="/reports/view" className="text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
            All reports →
          </Link>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const first = (raw: RawSearchParams, key: string) => {
  const v = raw[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

async function Dashboard({ searchParams }: { searchParams: PageProps<"/reports">["searchParams"] }) {
  const raw: RawSearchParams = await searchParams;
  // Stage 9 links (/reports?report=...) open the same report in the new viewer.
  const legacy = legacyReportHref(raw);
  if (legacy) redirect(legacy);

  const { currency, timezone } = await getBusinessContext();
  const today = calendarDateIn(timezone);
  const period = resolvePeriod({ preset: first(raw, "period"), from: first(raw, "from"), to: first(raw, "to") }, today);
  const a = await getAnalytics(period);
  const k = a.kpis;
  const pq = periodQuery(period);
  const view = (report: string, extra = "") => `/reports/view?report=${report}&${pq}${extra}`;
  const m = (v: string | number) => formatMoney(v, currency);
  const negative = (v: string) => v.trim().startsWith("-");

  return (
    <div className="flex flex-col gap-6" data-testid="reports-dashboard">
      <PeriodPicker period={period} today={today} />

      <section aria-label="Key figures" className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3">
        <StatTile testId="kpi-sales" label="Sales (invoiced)" value={m(k.sales)} detail={`${formatCount(k.invoices)} valid invoices · average ${m(k.averageInvoice)}`} icon={ShoppingCart} href={view("sales-trend")} />
        <StatTile testId="kpi-collections" label="Collections" value={m(k.collections)} detail="Payments received from shops (not sales)" icon={HandCoins} href={view("shop-payments")} />
        <StatTile
          testId="kpi-gross"
          label="Gross profit"
          value={m(k.grossProfit)}
          detail={k.grossMargin === null ? "No sales in the period" : `${k.grossMargin.toFixed(1)}% margin · sales − batch cost`}
          icon={TrendingUp}
          href={view("profit-by-product")}
        />
        <StatTile
          testId="kpi-net"
          label={negative(k.netProfit) ? "Net loss" : "Net profit"}
          value={<span className={negative(k.netProfit) ? "text-destructive" : undefined}>{m(k.netProfit)}</span>}
          detail="Gross − discounts, write-offs and expenses"
          icon={PiggyBank}
          href={view("profit-loss")}
        />
        <StatTile testId="kpi-expenses" label="Expenses" value={m(k.expenses)} detail="Posted expenses in the period" icon={Receipt} href={view("expenses-by-category")} />
        <StatTile testId="kpi-purchases" label="Purchases" value={m(k.purchases)} detail="Ordered or received (not payments)" icon={Truck} href={view("purchases-trend")} />
        <StatTile testId="kpi-supplier-payments" label="Paid to suppliers" value={m(k.supplierPayments)} detail="Supplier payments in the period" icon={Wallet} href={view("supplier-payments")} />
        <StatTile testId="kpi-receivables" label="Shops owe (now)" value={m(k.receivables)} detail="Outstanding shop balances" icon={Landmark} href="/reports/view?report=receivables" />
        <StatTile testId="kpi-payables" label="Owed to suppliers (now)" value={m(k.payables)} detail="Outstanding supplier balances" icon={Banknote} href="/reports/view?report=payables" />
        <StatTile testId="kpi-inventory" label="Stock value (now)" value={m(k.inventoryValue)} detail="Σ remaining × each batch's buying price" icon={Boxes} href="/reports/view?report=stock-valuation" />
      </section>

      <section aria-label="Charts" className="grid gap-4 lg:grid-cols-2">
        <ChartCard title="Sales and collections" description="Invoiced sales against money received, per period." href={view("sales-trend")}>
          <ColumnChart
            testId="chart-sales"
            label="Sales and collections"
            points={a.trend}
            grain={a.grain}
            currency={currency}
            series={[
              { key: "sales", label: "Sales", colorClass: "bg-series-1" },
              { key: "collections", label: "Collections", colorClass: "bg-series-2" },
            ]}
          />
        </ChartCard>
        <ChartCard title="Gross profit" description="Sales minus the buying cost of the batches delivered." href={view("profit-trend")}>
          <ColumnChart testId="chart-gross" label="Gross profit" points={a.trend} grain={a.grain} currency={currency} series={[{ key: "gross", label: "Gross profit", colorClass: "bg-series-1" }]} />
        </ChartCard>
        <ChartCard title="Purchases" description="Purchase orders recorded (ordered or received), per period." href={view("purchases-trend")}>
          <ColumnChart testId="chart-purchases" label="Purchases" points={a.trend} grain={a.grain} currency={currency} series={[{ key: "purchases", label: "Purchases", colorClass: "bg-series-1" }]} />
        </ChartCard>
        <ChartCard title="Expenses by category" description="Posted expenses in the period." href={view("expenses-by-category")}>
          <BarList testId="chart-expenses" items={a.expensesByCategory} currency={currency} empty="No expenses in this period." />
        </ChartCard>
        <ChartCard title="Top products" description="By invoiced sales in the period." href={view("sales-by-product")}>
          <BarList testId="chart-top-products" items={a.topProducts} currency={currency} empty="No sales in this period." />
        </ChartCard>
        <ChartCard title="Top shops" description="By invoiced sales in the period." href={view("sales-by-shop")}>
          <BarList testId="chart-top-shops" items={a.topShops} currency={currency} empty="No sales in this period." />
        </ChartCard>
        <ChartCard title="Shop outstanding" description="Largest balances shops owe now." href="/reports/view?report=receivables">
          <BarList testId="chart-shop-outstanding" items={a.shopOutstanding} currency={currency} empty="No shop owes anything." />
        </ChartCard>
        <ChartCard title="Supplier outstanding" description="Largest balances owed to suppliers now." href="/reports/view?report=payables">
          <BarList testId="chart-supplier-outstanding" items={a.supplierOutstanding} currency={currency} empty="Nothing is owed to suppliers." />
        </ChartCard>
        <ChartCard title="Stock status" description={`${formatCount(a.stock.active)} active products, now.`} href="/reports/view?report=stock-current">
          <StockStatusBar inStock={a.stock.inStock} low={a.stock.low} out={a.stock.out} />
        </ChartCard>
      </section>

      <section aria-labelledby="report-library" className="flex flex-col gap-3">
        <h2 id="report-library" className="text-lg font-semibold">
          Reports
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="report-categories">
          {REPORT_CATEGORIES.map((c) => (
            <Card key={c.key} className="gap-2 px-5 py-4">
              <h3 className="font-medium">{c.label}</h3>
              <p className="text-xs text-muted-foreground">{c.description}</p>
              <ul className="mt-1 flex flex-col gap-1 text-sm">
                {c.reports.map((r) => (
                  <li key={r.kind}>
                    <Link href={r.filters.includes("period") ? view(r.kind) : `/reports/view?report=${r.kind}`} className="hover:underline">
                      {r.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}

function ChartCard({ title, description, href, children }: { title: string; description: string; href: string; children: ReactNode }) {
  return (
    <Card className="gap-3 px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <Link href={href} className="shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline">
          Report →
        </Link>
      </div>
      {children}
    </Card>
  );
}
