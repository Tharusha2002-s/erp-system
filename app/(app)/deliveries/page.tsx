import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Ban, Banknote, Plus, ReceiptText, TrendingUp } from "lucide-react";
import { DeliveryList } from "@/components/deliveries/delivery-list";
import { StatTile } from "@/components/inventory/parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getBusinessContext } from "@/lib/business-context";
import { getDeliverySummary } from "@/lib/deliveries/queries";
import { marginPercent } from "@/lib/deliveries/rules";
import { parseSignedFixed } from "@/lib/fixed-decimal";
import { formatCalendarDate, formatCount, formatMoney } from "@/lib/format";

export const metadata: Metadata = { title: "Delivery history" };

export default function DeliveriesPage({ searchParams }: PageProps<"/deliveries">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Every sale: orders collected from shops and delivered, each with its invoice. Stock leaves only the batches you chose, when the order is collected."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/orders/new">
              <Plus aria-hidden />
              Collect order
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<TilesSkeleton />}>
        <SummaryTiles />
      </Suspense>
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/deliveries">["searchParams"] }) {
  return <DeliveryList raw={await searchParams} mode="deliveries" />;
}

async function SummaryTiles() {
  const [s, { currency }] = await Promise.all([getDeliverySummary(), getBusinessContext()]);
  const margin = marginPercent(parseSignedFixed(s.profit, 2)!, parseSignedFixed(s.sales, 2)!);
  const period = `${formatCalendarDate(s.monthStart)} – ${formatCalendarDate(s.today)}`;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile
        testId="dlv-sales"
        label="Sales this month"
        value={formatMoney(s.sales, currency)}
        detail={`${formatCount(s.invoices)} invoice${s.invoices === 1 ? "" : "s"} · ${period}`}
        icon={ReceiptText}
        href={`/deliveries?status=POSTED&from=${s.monthStart}&to=${s.today}`}
      />
      <StatTile
        testId="dlv-profit"
        label="Gross profit this month"
        value={formatMoney(s.profit, currency)}
        detail={`Owner only · cost of goods ${formatMoney(s.cogs, currency)}${margin === null ? "" : ` · ${margin.toFixed(1)}% margin`}`}
        icon={TrendingUp}
      />
      <StatTile
        testId="dlv-outstanding"
        label="Outstanding from shops"
        value={formatMoney(s.outstanding, currency)}
        detail={`${formatCount(s.openInvoices)} unpaid or part-paid delivered invoice${s.openInvoices === 1 ? "" : "s"}`}
        icon={Banknote}
        href="/invoices?status=POSTED&payment=UNPAID"
      />
      <StatTile testId="dlv-voided" label="Voided this month" value={formatCount(s.voided)} detail="Cancelled orders and voided invoices; stock returned to its batches" icon={Ban} href={`/deliveries?status=VOIDED&from=${s.monthStart}&to=${s.today}`} />
    </div>
  );
}

function TilesSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-28 rounded-xl" />
      ))}
    </div>
  );
}
