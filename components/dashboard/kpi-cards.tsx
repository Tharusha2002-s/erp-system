import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  BanknoteArrowDown,
  BanknoteArrowUp,
  Boxes,
  ChartLine,
  CircleDollarSign,
  ClipboardList,
  Coins,
  Flag,
  HandCoins,
  Landmark,
  Minus,
  Package,
  PackageX,
  PiggyBank,
  ReceiptText,
  Scale,
  ShoppingCart,
  Store,
  TrendingUp,
  TriangleAlert,
  Truck,
  Vault,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { cn } from "cn";
import { RefreshWhenVisible } from "@/components/finance/refresh-when-visible";
import { Card } from "@/components/ui/card";
import { type Delta, type Polarity, deltaOf, deltaTone, previousDay, sameDaysLastMonth, sparkline } from "@/lib/dashboard/kpi";
import { getBusinessBalance } from "@/lib/business-balance/queries";
import { getDashboardPeriod, getDashboardSummary, getMonthlySeries } from "@/lib/dashboard/queries";
import { getFinanceOverview, getProfitSummary } from "@/lib/finance/reports";
import { formatCalendarDate, formatCount, formatMoney, formatMonthKey } from "@/lib/format";
import { getInventorySummary } from "@/lib/inventory/queries";
import { pendingOrdersSummary } from "@/lib/orders/queries";

/**
 * Dashboard KPI cards, in six groups: today's results (compared with
 * yesterday, owner's request 28 Dec 2026), the business balance (T129), cash
 * and sales revenue (all time), balances right now, purchasing & sales
 * activity this month, and inventory. Every figure comes from the
 * existing calculations (dashboard summary, the finance overview behind the
 * Profit and loss report, the inventory summary and the monthly series); this
 * file only arranges them. Month figures are compared with the same days of
 * last month, so "this month so far" is never set against a whole month.
 */

type Accent = "month" | "balance" | "trade" | "stock";

type Kpi = {
  id: string;
  label: string;
  value: string;
  detail: ReactNode;
  icon: LucideIcon;
  href: string;
  negative?: boolean;
  /** Change against the same days of last month. */
  delta?: { delta: Delta; polarity: Polarity; kind: "money" | "count" };
  /** Last 12 months (this month so far last), drawn as a sparkline. */
  trend?: { values: number[]; label: string };
  /** A share of a whole, drawn as a thin meter. */
  meter?: { value: number; max: number; tone: "warning" | "critical"; label: string };
};

export async function KpiCards() {
  const period = await getDashboardPeriod();
  const previous = sameDaysLastMonth(period.today);
  // The month figures use the same calculation as the Profit and loss report, so the two always agree.
  const yesterday = previousDay(period.today);
  const range = (day: string) => `period=custom&from=${day}&to=${day}`;
  const [s, now, before, series, stock, bb, today, prior, orders] = await Promise.all([
    getDashboardSummary(),
    getFinanceOverview({ from: period.monthStart, to: period.today }),
    getFinanceOverview({ from: previous.from, to: previous.to }),
    getMonthlySeries(),
    getInventorySummary(),
    getBusinessBalance(),
    // Today's results by transaction date, in the business's time zone, with the Profit and loss calculation.
    getProfitSummary({ from: period.today, to: period.today }),
    getProfitSummary({ from: yesterday, to: yesterday }),
    pendingOrdersSummary(),
  ]);
  const { currency } = s.period;
  const rs = (value: string) => formatMoney(value, currency);
  const month = formatMonthKey(period.today.slice(0, 7), "long");
  const days = `1–${Number(period.today.slice(8, 10))} ${formatMonthKey(period.today.slice(0, 7))}`;
  const plural = (n: number, word: string, many = `${word}s`) => `${formatCount(n)} ${n === 1 ? word : many}`;
  const m = now.summary;
  const p = before.summary;
  const todaySales = Number(today.sales);
  const margin = todaySales > 0 ? `${((Number(today.grossProfit) / todaySales) * 100).toFixed(1)}% margin` : "Margin shows once something is sold today";
  const net = Number(today.netProfit);
  const reductions = Number(today.discounts) + Number(today.badDebts);
  const vs = { money: (current: string, prior: string, polarity: Polarity) => ({ delta: deltaOf(current, prior), polarity, kind: "money" as const }) };

  const groups: { id: string; title: string; subtitle: string; accent: Accent; kpis: Kpi[]; vsLabel?: string }[] = [
    {
      id: "today",
      title: "Financial overview",
      subtitle: `Today · ${formatCalendarDate(period.today)}`,
      accent: "month",
      vsLabel: "yesterday",
      kpis: [
        {
          id: "sales",
          label: "Today's revenue",
          value: rs(today.sales),
          detail: `${plural(today.invoices, "invoice")} today · voided ones excluded`,
          icon: TrendingUp,
          href: `/reports/view?report=invoices&${range(period.today)}`,
          delta: vs.money(today.sales, prior.sales, "up-good"),
        },
        {
          id: "gross-profit",
          label: "Today's profit",
          value: rs(today.grossProfit),
          detail: `${margin} · revenue − cost of goods (batch buying prices)`,
          icon: Coins,
          href: `/reports/view?report=profit-by-product&${range(period.today)}`,
          negative: Number(today.grossProfit) < 0,
          delta: vs.money(today.grossProfit, prior.grossProfit, "up-good"),
        },
        {
          id: "expenses",
          label: "Today's expenses",
          value: rs(today.expenses),
          detail: `${plural(today.expenseCount, "expense")} dated today`,
          icon: ReceiptText,
          href: `/expenses?from=${period.today}&to=${period.today}`,
          delta: vs.money(today.expenses, prior.expenses, "up-bad"),
        },
        {
          id: "profit",
          label: net < 0 ? "Today's net profit (loss)" : "Today's net profit",
          value: rs(today.netProfit),
          detail: reductions > 0 ? `Profit − expenses − discounts and write-offs (${rs(String(reductions))})` : "Today's profit − today's expenses",
          icon: PiggyBank,
          href: `/reports/view?report=profit-loss&${range(period.today)}`,
          negative: net < 0,
          delta: vs.money(today.netProfit, prior.netProfit, "up-good"),
        },
      ],
    },
    {
      id: "business",
      title: "Business balance",
      subtitle: "Right now · changed only by your entries, supplier payments and expenses",
      accent: "balance",
      kpis: [
        {
          id: "business-balance",
          label: "Business balance",
          value: rs(bb.current),
          detail: "Opening + your entries − paid to suppliers − expenses",
          icon: Landmark,
          href: "/payments/business-balance",
          negative: Number(bb.current) < 0,
        },
        {
          id: "business-opening",
          label: "Opening business balance",
          value: rs(bb.opening),
          detail: bb.openingEntry ? `${bb.openingEntry.number} · set by you, never changed by sales` : "Not set yet: set it on Business balance",
          icon: Flag,
          href: "/payments/business-balance",
        },
        {
          id: "sales-moved",
          label: "Sales revenue moved in",
          value: rs(bb.salesMoved),
          detail: `Your Sales revenue entries · ${rs(bb.salesNotMoved)} not yet moved`,
          icon: ArrowLeftRight,
          href: "/payments/business-balance",
          negative: Number(bb.salesMoved) < 0,
        },
        {
          id: "cash-moved",
          label: "Cash moved in",
          value: rs(bb.cashMoved),
          detail: "Your Cash entries (add − deduct)",
          icon: BanknoteArrowDown,
          href: "/payments/business-balance",
          negative: Number(bb.cashMoved) < 0,
        },
      ],
    },
    {
      id: "cash-sales",
      title: "Cash & sales revenue",
      subtitle: "All time · revenue is not cash",
      accent: "month",
      kpis: [
        {
          id: "opening-cash",
          label: "Opening cash balance",
          value: rs(bb.openingCash),
          detail: "Cashbook opening balance · never changed by sales",
          icon: Vault,
          href: "/reports/view?report=cashbook",
        },
        {
          id: "money-received",
          label: "Money received from shops",
          value: rs(bb.moneyReceived),
          detail: `${plural(bb.moneyReceivedCount, "payment")} · actual money in`,
          icon: HandCoins,
          href: "/payments/received",
        },
        {
          id: "total-sales",
          label: "Total sales revenue",
          value: rs(bb.totalSales),
          detail: `${plural(bb.invoiceCount, "valid invoice")} · paid or not`,
          icon: ChartLine,
          href: "/invoices",
        },
        {
          id: "sales-not-moved",
          label: "Sales revenue not yet moved",
          value: rs(bb.salesNotMoved),
          detail: "Total sales revenue − sales revenue moved in",
          icon: CircleDollarSign,
          href: "/payments/business-balance",
          negative: Number(bb.salesNotMoved) < 0,
        },
      ],
    },
    {
      id: "balances",
      title: "Balances",
      subtitle: "Right now",
      accent: "balance",
      kpis: [
        {
          id: "cash",
          label: "Available cash",
          value: rs(s.cash.balance),
          detail: `Cashbook · this month in ${rs(m.cashIn)}, out ${rs(m.cashOut)}`,
          icon: Banknote,
          href: "/reports/view?report=cashbook",
          negative: Number(s.cash.balance) < 0,
        },
        {
          id: "receivables",
          label: "Shops owe us",
          value: rs(s.receivables.outstanding),
          detail: `${plural(s.receivables.shops, "shop")} · ${plural(s.receivables.invoices, "unpaid invoice")}`,
          icon: Store,
          href: "/payments/receivables",
        },
        {
          id: "payables",
          label: "We owe suppliers",
          value: rs(s.payables.outstanding),
          detail: `${plural(s.payables.suppliers, "supplier")} · ${plural(s.payables.purchases, "unpaid purchase")}`,
          icon: Wallet,
          href: "/payments/payables",
        },
        {
          id: "net-position",
          label: "Net position",
          value: rs(s.netPosition),
          detail: "Shops owe us − we owe suppliers",
          icon: Scale,
          href: "/payments",
          negative: Number(s.netPosition) < 0,
        },
        {
          // T132: collected, not yet delivered: never part of what shops owe.
          id: "pending-orders",
          label: "Pending orders",
          value: rs(orders.value),
          detail: `${plural(orders.count, "order")} · ${plural(orders.shops, "shop")} · in sales, not owed until delivered`,
          icon: ClipboardList,
          href: "/orders",
        },
      ],
    },
    {
      id: "trade",
      title: "Purchasing & sales",
      subtitle: `${month} so far · ${days}`,
      accent: "trade",
      kpis: [
        {
          id: "purchases",
          label: "Purchases",
          value: rs(s.purchases.month),
          detail: `${month} · ${plural(s.purchases.monthCount, "purchase")} · Today ${rs(s.purchases.today)}`,
          icon: ShoppingCart,
          href: "/purchases",
          delta: vs.money(m.purchases, p.purchases, "neutral"),
          trend: { values: series.purchases.map((x) => x.value), label: "Purchases by month, last 12 months (this month so far last)" },
        },
        {
          id: "deliveries",
          label: "Deliveries",
          value: formatCount(m.invoices),
          detail: "Delivery invoices issued (voided ones excluded)",
          icon: Truck,
          href: "/deliveries",
          delta: { delta: deltaOf(String(m.invoices), String(p.invoices), 0), polarity: "up-good", kind: "count" },
        },
        {
          id: "collections",
          label: "Collected from shops",
          value: rs(m.collections),
          detail: `${plural(now.receivables.collectionsCount, "payment")} received`,
          icon: HandCoins,
          href: "/payments/received",
          delta: vs.money(m.collections, p.collections, "up-good"),
        },
        {
          id: "supplier-payments",
          label: "Paid to suppliers",
          value: rs(m.supplierPayments),
          detail: `${plural(now.payables.paymentsCount, "payment")} made`,
          icon: BanknoteArrowUp,
          href: "/payments/supplier-payments",
          delta: vs.money(m.supplierPayments, p.supplierPayments, "neutral"),
        },
      ],
    },
    {
      id: "stock",
      title: "Inventory",
      subtitle: "Right now",
      accent: "stock",
      kpis: [
        {
          id: "products",
          label: "Products",
          value: formatCount(s.products.active),
          detail: s.products.inactive > 0 ? `Active · ${formatCount(s.products.inactive)} inactive` : "Active products",
          icon: Package,
          href: "/products",
        },
        {
          id: "stock-value",
          label: "Stock value",
          value: rs(s.stock.value),
          detail: `At buying cost · ${plural(s.stock.batchesInStock, "batch", "batches")} in stock`,
          icon: Boxes,
          href: "/inventory",
        },
        {
          id: "low-stock",
          label: "Low stock",
          value: formatCount(stock.lowStock),
          detail: "At or below the reorder level, still in stock",
          icon: TriangleAlert,
          href: "/inventory/low-stock?stock=low",
          meter: { value: stock.lowStock, max: stock.activeProducts, tone: "warning", label: `${formatCount(stock.lowStock)} of ${plural(stock.activeProducts, "active product")}` },
        },
        {
          id: "out-of-stock",
          label: "Out of stock",
          value: formatCount(stock.outOfStock),
          detail: "Active products with nothing available",
          icon: PackageX,
          href: "/inventory/low-stock?stock=out",
          meter: { value: stock.outOfStock, max: stock.activeProducts, tone: "critical", label: `${formatCount(stock.outOfStock)} of ${plural(stock.activeProducts, "active product")}` },
        },
      ],
    },
  ];

  return (
    <div className="flex flex-col gap-7" data-testid="kpi-groups">
      {/* Fresh figures when the owner comes back to the dashboard (sales or expenses saved elsewhere). */}
      <RefreshWhenVisible />
      {groups.map((group) => (
        <section
          key={group.id}
          aria-labelledby={`kpi-group-${group.id}`}
          className="flex flex-col gap-3"
          data-testid={`kpi-group-${group.id}`}
          style={{ "--kpi-accent": `var(--kpi-${group.accent})` } as CSSProperties}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <h2 id={`kpi-group-${group.id}`} className="flex items-center gap-2 text-sm font-semibold tracking-tight">
              <span className="size-2 rounded-full bg-(--kpi-accent)" aria-hidden />
              {group.title}
            </h2>
            <p className="text-xs text-muted-foreground">{group.subtitle}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {group.kpis.map((kpi) => (
              <KpiCard key={kpi.id} kpi={kpi} currency={currency} vsLabel={group.vsLabel ?? previous.label} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function KpiCard({ kpi, currency, vsLabel }: { kpi: Kpi; currency: string; vsLabel: string }) {
  const Icon = kpi.icon;
  return (
    <Link
      href={kpi.href}
      className="group/kpi rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      data-testid={`kpi-${kpi.id}`}
    >
      <Card
        className={cn(
          "relative h-full gap-3 px-5 py-4 shadow-xs",
          "transition-[translate,box-shadow] duration-200 ease-out group-hover/kpi:-translate-y-0.5 group-hover/kpi:shadow-md",
          "group-hover/kpi:ring-[color-mix(in_oklab,var(--kpi-accent)_35%,transparent)] motion-reduce:transition-none motion-reduce:group-hover/kpi:translate-y-0",
        )}
      >
        {/* A faint wash of the group colour along the top edge. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-linear-to-b from-[color-mix(in_oklab,var(--kpi-accent)_7%,transparent)] to-transparent" />
        <div className="relative flex items-start justify-between gap-3">
          <p className="text-sm font-medium text-muted-foreground">{kpi.label}</p>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_oklab,var(--kpi-accent)_13%,transparent)] text-(--kpi-accent) ring-1 ring-[color-mix(in_oklab,var(--kpi-accent)_20%,transparent)] ring-inset">
            <Icon className="size-[1.125rem]" aria-hidden />
          </span>
        </div>
        {/* Proportional figures on the headline number (no tabular-nums). */}
        <p className={cn("relative text-2xl font-semibold tracking-tight sm:text-[1.65rem]", kpi.negative && "text-destructive")} data-testid={`kpi-${kpi.id}-value`}>
          {kpi.value}
        </p>
        {kpi.delta && <DeltaLine id={kpi.id} {...kpi.delta} currency={currency} vsLabel={vsLabel} />}
        {kpi.meter && <Meter id={kpi.id} {...kpi.meter} />}
        {kpi.trend && <Sparkline values={kpi.trend.values} label={kpi.trend.label} />}
        <p className="relative mt-auto text-xs text-muted-foreground">{kpi.detail}</p>
      </Card>
    </Link>
  );
}

/** "+12.5% vs 1–28 Nov": arrow + signed figure (never colour alone), tinted by whether the change is good news. */
function DeltaLine({ id, delta, polarity, kind, currency, vsLabel }: { id: string; delta: Delta; polarity: Polarity; kind: "money" | "count"; currency: string; vsLabel: string }) {
  const tone = deltaTone(delta, polarity);
  const Arrow = delta.direction === "up" ? ArrowUpRight : delta.direction === "down" ? ArrowDownRight : Minus;
  const sign = delta.direction === "up" ? "+" : "";
  const amount = kind === "money" ? formatMoney(delta.change, currency) : formatCount(Number(delta.change));
  const text = delta.direction === "flat" ? "No change" : (delta.percent ?? `${sign}${amount}`);
  return (
    <div className="relative flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" data-testid={`kpi-${id}-delta`}>
      <span
        className={cn(
          "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-medium",
          tone === "good" && "bg-status-good/10 text-delta-good",
          tone === "bad" && "bg-destructive/10 text-destructive",
          tone === "neutral" && "bg-muted text-muted-foreground",
        )}
      >
        <Arrow className="size-3.5" aria-hidden />
        {text}
      </span>
      <span className="text-muted-foreground">vs {vsLabel}</span>
    </div>
  );
}

/** A share of a whole (e.g. 2 of 40 products): status fill on a lighter track of the same colour. */
function Meter({ id, value, max, tone, label }: { id: string; value: number; max: number; tone: "warning" | "critical"; label: string }) {
  const share = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const fill = tone === "warning" ? "var(--status-warning)" : "var(--status-critical)";
  return (
    <div className="relative flex flex-col gap-1.5">
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.max(max, 1)}
        aria-valuenow={value}
        className="h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: `color-mix(in oklab, ${fill} 18%, transparent)` }}
        data-testid={`kpi-${id}-meter`}
      >
        <div className="h-full rounded-full" style={{ width: `${share}%`, background: fill }} />
      </div>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

/**
 * 12 months at a glance: the line in the muted ink, a faint wash of the group
 * colour, and this month's point in the group colour. Exact monthly figures,
 * with hover and a table view, are in the monthly charts below.
 */
function Sparkline({ values, label }: { values: number[]; label: string }) {
  const geometry = sparkline(values);
  if (!geometry) return null;
  return (
    <div role="img" aria-label={`${label}. Exact figures in the monthly chart below.`} className="relative h-9 w-full">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
        <path d={geometry.area} fill="color-mix(in oklab, var(--kpi-accent) 10%, transparent)" />
        <path d={geometry.line} fill="none" stroke="var(--muted-foreground)" strokeOpacity={0.55} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span
        aria-hidden
        className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-(--kpi-accent) ring-2 ring-card"
        style={{ left: `${geometry.last.x}%`, top: `${geometry.last.y}%` }}
      />
    </div>
  );
}
