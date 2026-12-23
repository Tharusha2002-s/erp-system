import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StatementView } from "@/components/finance/statement-view";
import { DetailSkeleton } from "@/components/page-parts";
import { getShopStatement, periodOf } from "@/lib/finance/queries";

export const metadata: Metadata = { title: "Shop statement" };

export default function StatementPage(props: PageProps<"/payments/shops/[id]/statement">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Statement {...props} />
    </Suspense>
  );
}

/** Account statement for one shop: opening balance, every invoice, payment and adjustment, running and closing balance. */
async function Statement({ params, searchParams }: PageProps<"/payments/shops/[id]/statement">) {
  const { id } = await params;
  const raw = await searchParams;
  const period = await periodOf(raw);
  const st = await getShopStatement(id, period.from, period.to);
  if (!st) notFound();
  return <StatementView st={st} backHref={`/payments/shops/${id}`} today={period.today} />;
}
