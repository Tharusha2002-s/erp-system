import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, BarChart3, ClipboardList, FileText, PackageCheck, ShoppingCart, Truck } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { OrderStatusBadge, PaymentStatusBadge, RecordStatusBadge, StockLevelBadge } from "@/components/status-badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  getDashboardSummary,
  getLowStockProducts,
  getMonthlySeries,
  getRecentDeliveries,
  getRecentPurchases,
  getRecentSales,
} from "@/lib/dashboard/queries";
import type { MonthlyPoint } from "@/lib/dashboard/queries";
import { formatCalendarDate, formatCount, formatMoney, formatMonthKey, formatQuantity } from "@/lib/format";
import { MonthlyChart } from "./monthly-chart";

// ------------------------------------------------------------ helpers ---

export function SectionCard({
  title,
  description,
  href,
  linkLabel = "View all",
  children,
  className,
  testId,
  aside,
}: {
  title: string;
  description?: string;
  href?: string;
  linkLabel?: string;
  children: ReactNode;
  className?: string;
  testId?: string;
  /** Short figure shown at the top right instead of a link. */
  aside?: ReactNode;
}) {
  return (
    <Card className={className} data-testid={testId}>
      <CardHeader>
        {/* Section titles are real headings for screen-reader navigation. */}
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {aside && <CardAction className="text-right">{aside}</CardAction>}
        {href && !aside && (
          <CardAction>
            <Link
              href={href}
              className="inline-flex items-center gap-1 rounded text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {linkLabel}
              <ArrowRight className="size-3" aria-hidden />
            </Link>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function ListRow({ primary, secondary, value, badge }: { primary: ReactNode; secondary: ReactNode; value: ReactNode; badge: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-medium">{primary}</span>
        <span className="truncate text-xs text-muted-foreground">{secondary}</span>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-sm font-medium tabular-nums">{value}</span>
        {badge}
      </div>
    </li>
  );
}

// -------------------------------------------------------------- charts ---

/** The current month's exact figure, for the chart card header. */
function CurrentMonthFigure({ points, currency, testId }: { points: MonthlyPoint[]; currency: string; testId: string }) {
  const current = points[points.length - 1];
  return (
    <div className="flex flex-col" data-testid={testId}>
      <span className="text-sm font-semibold whitespace-nowrap">{formatMoney(current.amount, currency)}</span>
      <span className="text-xs whitespace-nowrap text-muted-foreground">{formatMonthKey(current.month, "long")}</span>
    </div>
  );
}

export async function MonthlySalesCard() {
  const { sales, currency } = await getMonthlySeries();
  const hasData = sales.some((point) => point.value > 0);
  return (
    <SectionCard
      title="Monthly Sales"
      description="Completed delivery invoices, last 12 months"
      testId="chart-sales"
      aside={hasData && <CurrentMonthFigure points={sales} currency={currency} testId="chart-sales-current" />}
    >
      {hasData ? (
        <MonthlyChart points={sales} currency={currency} seriesLabel="Sales" />
      ) : (
        <EmptyState icon={BarChart3} title="No sales recorded yet" description="Monthly sales appear here once deliveries are recorded." />
      )}
    </SectionCard>
  );
}

export async function MonthlyPurchasesCard() {
  const { purchases, currency } = await getMonthlySeries();
  const hasData = purchases.some((point) => point.value > 0);
  return (
    <SectionCard
      title="Monthly Purchases"
      description="Supplier purchases, last 12 months"
      testId="chart-purchases"
      aside={hasData && <CurrentMonthFigure points={purchases} currency={currency} testId="chart-purchases-current" />}
    >
      {hasData ? (
        <MonthlyChart points={purchases} currency={currency} seriesLabel="Purchases" />
      ) : (
        <EmptyState icon={BarChart3} title="No purchases recorded yet" description="Monthly purchases appear here once supplier purchases are recorded." />
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------- business overview ---

export async function BusinessOverviewCard() {
  const s = await getDashboardSummary();
  const { currency } = s.period;
  const rows: { label: string; value: string; note?: string; id: string }[] = [
    { id: "gross-profit", label: "Gross profit (this month)", value: formatMoney(s.sales.monthGrossProfit, currency), note: "Sales minus batch buying cost" },
    { id: "collections", label: "Collections (this month)", value: formatMoney(s.cash.collectionsMonth, currency) },
    { id: "supplier-payments", label: "Supplier payments (this month)", value: formatMoney(s.cash.supplierPaymentsMonth, currency) },
    { id: "expenses", label: "Expenses (this month)", value: formatMoney(s.cash.expensesMonth, currency) },
    { id: "cash-balance", label: "Net cash (cashbook)", value: formatMoney(s.cash.balance, currency), note: "All money in minus money out" },
    { id: "shops", label: "Active shops", value: formatCount(s.counts.activeShops) },
    { id: "suppliers", label: "Active suppliers", value: formatCount(s.counts.activeSuppliers) },
    { id: "low-stock", label: "Low-stock products", value: formatCount(s.counts.lowStockProducts) },
  ];
  return (
    <SectionCard title="Business Overview" description="Owner-only figures" testId="business-overview">
      <dl className="divide-y">
        {rows.map((row) => (
          <div key={row.id} className="flex items-baseline justify-between gap-4 py-2.5 first:pt-0 last:pb-0" data-testid={`overview-${row.id}`}>
            <dt className="flex flex-col">
              <span className="text-sm">{row.label}</span>
              {row.note && <span className="text-xs text-muted-foreground">{row.note}</span>}
            </dt>
            <dd className="text-sm font-medium tabular-nums whitespace-nowrap">{row.value}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}

// ------------------------------------------------------------ low stock ---

export async function LowStockCard() {
  const { total, items } = await getLowStockProducts(6);
  return (
    <SectionCard
      title="Low Stock Products"
      description={total > 0 ? `${formatCount(total)} product${total === 1 ? "" : "s"} at or below minimum stock` : "Products at or below their minimum stock"}
      href="/inventory"
      linkLabel="Inventory"
      testId="low-stock"
    >
      {items.length === 0 ? (
        <EmptyState
          icon={PackageCheck}
          title="No low-stock products"
          description="Products whose available stock falls to their minimum level will be listed here."
          compact
        />
      ) : (
        <ul className="divide-y">
          {items.map((item) => (
            <ListRow
              key={item.id}
              primary={
                <>
                  {item.nameEn}
                  {item.nameSi && <span className="ml-2 font-normal text-muted-foreground">{item.nameSi}</span>}
                </>
              }
              secondary={`${item.sku ? `${item.sku} · ` : ""}Minimum ${formatQuantity(item.minimum)} ${item.unit}`}
              value={`${formatQuantity(item.available)} ${item.unit}`}
              badge={<StockLevelBadge outOfStock={Number(item.available) <= 0} />}
            />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

// --------------------------------------------------------- recent lists ---

export async function RecentSalesCard() {
  const [sales, { period }] = await Promise.all([getRecentSales(5), getDashboardSummary()]);
  return (
    <SectionCard title="Recent Sales" description="Latest sales: orders and delivered invoices" href="/invoices" testId="recent-sales">
      {sales.length === 0 ? (
        <EmptyState icon={FileText} title="No sales yet" description="Invoices appear here once deliveries to shops are recorded." compact />
      ) : (
        <ul className="divide-y">
          {sales.map((sale) => (
            <ListRow
              key={sale.id}
              primary={sale.invoiceNumber}
              secondary={`${sale.shopName} · ${formatCalendarDate(sale.date)}`}
              value={formatMoney(sale.total, period.currency)}
              badge={sale.pending ? <OrderStatusBadge status="PENDING_DELIVERY" /> : <PaymentStatusBadge status={sale.paymentStatus} />}
            />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export async function RecentPurchasesCard() {
  const [purchases, { period }] = await Promise.all([getRecentPurchases(5), getDashboardSummary()]);
  return (
    <SectionCard title="Recent Purchases" description="Latest supplier purchases" href="/purchases" testId="recent-purchases">
      {purchases.length === 0 ? (
        <EmptyState icon={ShoppingCart} title="No purchases yet" description="Supplier purchases appear here once they are recorded." compact />
      ) : (
        <ul className="divide-y">
          {purchases.map((purchase) => (
            <ListRow
              key={purchase.id}
              primary={purchase.purchaseNumber}
              secondary={`${purchase.supplierName} · ${formatCalendarDate(purchase.date)} · ${purchase.lines} line${purchase.lines === 1 ? "" : "s"}`}
              value={formatMoney(purchase.total, period.currency)}
              badge={<PaymentStatusBadge status={purchase.paymentStatus} />}
            />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export async function RecentDeliveriesCard() {
  const deliveries = await getRecentDeliveries(5);
  return (
    <SectionCard
      title="Recent Deliveries"
      description="Latest deliveries to shops"
      href="/deliveries"
      testId="recent-deliveries"
      className="md:col-span-2 xl:col-span-1"
    >
      {deliveries.length === 0 ? (
        <EmptyState icon={Truck} title="No deliveries yet" description="Deliveries to shops appear here once they are recorded." compact />
      ) : (
        <ul className="divide-y">
          {deliveries.map((delivery) => (
            <ListRow
              key={delivery.id}
              primary={delivery.shopName}
              secondary={`${delivery.invoiceNumber} · ${formatCalendarDate(delivery.date)}`}
              value={`${delivery.lines} item${delivery.lines === 1 ? "" : "s"}`}
              badge={<RecordStatusBadge status={delivery.status} />}
            />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

// ------------------------------------------------------- intro / notice ---

export async function DashboardNotice() {
  const s = await getDashboardSummary();
  if (s.hasTransactions) return null;
  return (
    <div className="flex items-start gap-3 rounded-xl border border-dashed bg-background px-4 py-3 text-sm" role="note" data-testid="no-transactions-notice">
      <ClipboardList className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <p className="text-muted-foreground">
        <span className="font-medium text-foreground">No transactions recorded yet.</span> All figures below come straight from the
        database and will update automatically as purchases, deliveries, payments and expenses are recorded in their modules.
      </p>
    </div>
  );
}
