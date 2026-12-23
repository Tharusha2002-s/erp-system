import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AdjustmentForm } from "@/components/finance/adjustment-form";
import { PartyChooser } from "@/components/finance/parts";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { chooseShops, getShopForFinance, periodOf } from "@/lib/finance/queries";
import { createShopAdjustment } from "@/lib/finance/shop-actions";
import { first } from "@/lib/list-params";

export const metadata: Metadata = { title: "Adjust outstanding balance" };

export default function NewAdjustmentPage({ searchParams }: PageProps<"/payments/adjustments/new">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <NewAdjustment searchParams={searchParams} />
    </Suspense>
  );
}

async function NewAdjustment({ searchParams }: { searchParams: PageProps<"/payments/adjustments/new">["searchParams"] }) {
  const raw = await searchParams;
  const shopId = first(raw, "shop");
  const [{ currency }, { today }] = await Promise.all([getBusinessContext(), periodOf({})]);
  if (!shopId) {
    const q = first(raw, "q").normalize("NFC").trim().slice(0, 100);
    const shops = await chooseShops(q, false);
    return (
      <div className="flex flex-col gap-5">
        <PageIntro back={{ href: "/payments/adjustments", label: "Balance adjustments" }} />
        <PageHeading>Adjust outstanding balance</PageHeading>
        <PartyChooser
          title="Choose the shop"
          description="Every active shop, and any inactive shop that still owes money."
          query={q}
          action="/payments/adjustments/new"
          rows={shops.map((s) => ({ id: s.id, name: s.name, detail: s.city ?? "", outstanding: s.outstanding }))}
          hrefFor={(id) => `/payments/adjustments/new?shop=${id}`}
          emptyText="No shop matches."
          currency={currency}
        />
      </div>
    );
  }
  const data = await getShopForFinance(shopId);
  if (!data) notFound();
  return (
    <div className="flex flex-col gap-5">
      <PageIntro back={{ href: `/payments/shops/${data.shop.id}`, label: data.shop.name }} />
      <PageHeading>Adjust outstanding balance: {data.shop.name}</PageHeading>
      <Card>
        <CardContent>
          <AdjustmentForm shop={{ id: data.shop.id, name: data.shop.name, outstanding: data.balance.outstanding }} items={data.items} requestId={randomUUID()} today={today} currency={currency} action={createShopAdjustment} />
        </CardContent>
      </Card>
    </div>
  );
}
