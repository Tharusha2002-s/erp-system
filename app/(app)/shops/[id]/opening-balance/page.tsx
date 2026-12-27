import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OpeningBalanceForm } from "@/components/finance/opening-balance-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { addShopOpeningBalance } from "@/lib/finance/opening-actions";
import { formatMoney } from "@/lib/format";
import { getShop } from "@/lib/master-data/shops";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Shop opening balance" };

export default function ShopOpeningBalancePage({ params }: PageProps<"/shops/[id]/opening-balance">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <ShopOpening params={params} />
      </Suspense>
    </div>
  );
}

async function ShopOpening({ params }: { params: PageProps<"/shops/[id]/opening-balance">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [shop, { currency }] = await Promise.all([getShop(id), getBusinessContext()]);
  if (!shop) notFound();
  return (
    <>
      <PageIntro back={{ href: `/shops/${shop.id}`, label: shop.name }} description="What this shop already owed you before you started using the ERP." />
      <PageHeading>Opening balance: {shop.name}</PageHeading>
      <Card>
        <CardContent>
          {shop.opening ? (
            <p className="text-sm" data-testid="opening-exists">
              This shop already has an opening balance of {formatMoney(shop.opening.amount, currency)} (
              <Link href={`/payments/adjustments/${shop.opening.id}`} className="font-medium hover:underline">
                {shop.opening.number}
              </Link>
              ). To change it, reverse that one first (only while nothing has been paid against it), then add the correct amount here.
            </p>
          ) : (
            <OpeningBalanceForm party="shop" action={addShopOpeningBalance.bind(null, shop.id)} requestId={randomUUID()} cancelHref={`/shops/${shop.id}`} />
          )}
        </CardContent>
      </Card>
    </>
  );
}
