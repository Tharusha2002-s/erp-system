import { Suspense } from "react";
import type { Metadata } from "next";
import { Greeting } from "@/components/dashboard/greeting";
import { KpiCards } from "@/components/dashboard/kpi-cards";
import {
  BusinessOverviewCard,
  DashboardNotice,
  LowStockCard,
  MonthlyPurchasesCard,
  MonthlySalesCard,
  RecentDeliveriesCard,
  RecentPurchasesCard,
  RecentSalesCard,
} from "@/components/dashboard/sections";
import { GreetingSkeleton, KpiCardsSkeleton, SectionSkeleton } from "@/components/dashboard/skeletons";

export const metadata: Metadata = { title: "Dashboard" };

/**
 * Owner dashboard (SRS 8.1). The page frame is static; every section reads
 * the session and live data, so each streams in behind its own Suspense
 * boundary. All data comes from PostgreSQL via lib/dashboard/queries.ts,
 * where each query verifies the owner session first.
 */
export default function DashboardPage() {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <Suspense fallback={<GreetingSkeleton />}>
        <Greeting />
      </Suspense>

      <Suspense fallback={null}>
        <DashboardNotice />
      </Suspense>

      <Suspense fallback={<KpiCardsSkeleton />}>
        <KpiCards />
      </Suspense>

      <div className="grid gap-6 lg:grid-cols-2">
        <Suspense fallback={<SectionSkeleton title="monthly sales" chart />}>
          <MonthlySalesCard />
        </Suspense>
        <Suspense fallback={<SectionSkeleton title="monthly purchases" chart />}>
          <MonthlyPurchasesCard />
        </Suspense>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <Suspense fallback={<SectionSkeleton title="business overview" rows={8} />}>
            <BusinessOverviewCard />
          </Suspense>
        </div>
        <div className="lg:col-span-3">
          <Suspense fallback={<SectionSkeleton title="low stock products" rows={6} />}>
            <LowStockCard />
          </Suspense>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        <Suspense fallback={<SectionSkeleton title="recent sales" />}>
          <RecentSalesCard />
        </Suspense>
        <Suspense fallback={<SectionSkeleton title="recent purchases" />}>
          <RecentPurchasesCard />
        </Suspense>
        <Suspense fallback={<div className="md:col-span-2 xl:col-span-1"><SectionSkeleton title="recent deliveries" /></div>}>
          <RecentDeliveriesCard />
        </Suspense>
      </div>
    </div>
  );
}
