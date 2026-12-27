import Link from "next/link";
import { Boxes, Package, PiggyBank, Scale, ShoppingCart, Store, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import { Card } from "@/components/ui/card";
import { getDashboardPeriod, getDashboardSummary } from "@/lib/dashboard/queries";
import { getFinanceOverview } from "@/lib/finance/reports";
import { formatCount, formatMoney, formatMonthKey } from "@/lib/format";

type Kpi = {
  id: string;
  label: string;
  value: string;
  detail: string;
  icon: LucideIcon;
  href: string;
  negative?: boolean;
};

function KpiCard({ kpi }: { kpi: Kpi }) {
  const Icon = kpi.icon;
  return (
    <Link
      href={kpi.href}
      className="group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      data-testid={`kpi-${kpi.id}`}
    >
      <Card className="h-full gap-3 px-5 py-4 transition-colors group-hover:bg-muted/40">
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm font-medium text-muted-foreground">{kpi.label}</p>
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Icon className="size-4" aria-hidden />
          </span>
        </div>
        {/* Proportional figures on the headline number (no tabular-nums). */}
        <p className={cn("text-2xl font-semibold tracking-tight", kpi.negative && "text-destructive")} data-testid={`kpi-${kpi.id}-value`}>
          {kpi.value}
        </p>
        <p className="text-xs text-muted-foreground">{kpi.detail}</p>
      </Card>
    </Link>
  );
}

export async function KpiCards() {
  const period = await getDashboardPeriod();
  // Profit: the same calculation as the Profit and loss report for this month, so the two always agree.
  const [s, overview] = await Promise.all([getDashboardSummary(), getFinanceOverview({ from: period.monthStart, to: period.today })]);
  const { currency } = s.period;
  const profit = overview.summary;
  const net = Number(profit.netProfit);
  const sales = Number(profit.sales);
  const grossMargin = sales > 0 ? ` (${((Number(profit.grossProfit) / sales) * 100).toFixed(1)}%)` : "";
  const month = formatMonthKey(s.period.today.slice(0, 7), "long");
  const plural = (n: number, word: string, many = `${word}s`) => `${formatCount(n)} ${n === 1 ? word : many}`;

  const kpis: Kpi[] = [
    {
      id: "products",
      label: "Total Products",
      value: formatCount(s.products.active),
      detail: s.products.inactive > 0 ? `Active · ${formatCount(s.products.inactive)} inactive` : "Active products",
      icon: Package,
      href: "/products",
    },
    {
      id: "stock-value",
      label: "Total Stock Value",
      value: formatMoney(s.stock.value, currency),
      detail: `At buying cost · ${plural(s.stock.batchesInStock, "batch", "batches")} in stock`,
      icon: Boxes,
      href: "/inventory",
    },
    {
      id: "sales",
      label: "Total Sales",
      value: formatMoney(s.sales.month, currency),
      detail: `${month} · ${plural(s.sales.monthInvoices, "invoice")} · Today ${formatMoney(s.sales.today, currency)}`,
      icon: TrendingUp,
      href: "/invoices",
    },
    {
      id: "profit",
      label: net < 0 ? "Total Profit (loss)" : "Total Profit",
      value: formatMoney(profit.netProfit, currency),
      detail: `${month} · after costs and expenses · Gross ${formatMoney(profit.grossProfit, currency)}${grossMargin}`,
      icon: PiggyBank,
      href: "/reports/view?report=profit-loss",
      negative: net < 0,
    },
    {
      id: "purchases",
      label: "Total Purchases",
      value: formatMoney(s.purchases.month, currency),
      detail: `${month} · ${plural(s.purchases.monthCount, "purchase")} · Today ${formatMoney(s.purchases.today, currency)}`,
      icon: ShoppingCart,
      href: "/purchases",
    },
    {
      id: "receivables",
      label: "Outstanding Shop Payments",
      value: formatMoney(s.receivables.outstanding, currency),
      detail: `${plural(s.receivables.shops, "shop")} · ${plural(s.receivables.invoices, "unpaid invoice")}`,
      icon: Store,
      href: "/payments",
    },
    {
      id: "payables",
      label: "Supplier Payables",
      value: formatMoney(s.payables.outstanding, currency),
      detail: `${plural(s.payables.suppliers, "supplier")} · ${plural(s.payables.purchases, "unpaid purchase")}`,
      icon: Wallet,
      href: "/payments",
    },
    {
      id: "net-position",
      label: "Net Position",
      value: formatMoney(s.netPosition, currency),
      detail: "Shops owe us − we owe suppliers (opening balances included)",
      icon: Scale,
      href: "/payments",
      negative: Number(s.netPosition) < 0,
    },
  ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {kpis.map((kpi) => (
        <KpiCard key={kpi.id} kpi={kpi} />
      ))}
    </div>
  );
}
