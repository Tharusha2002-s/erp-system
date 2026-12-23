import { Suspense } from "react";
import type { Metadata } from "next";
import { SHOP_SECTIONS } from "@/components/master-data/contact-configs";
import { ContactForm } from "@/components/master-data/contact-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { first } from "@/lib/list-params";
import { createShop } from "@/lib/master-data/shop-actions";

export const metadata: Metadata = { title: "New shop" };

export default function NewShopPage({ searchParams }: PageProps<"/shops/new">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <NewShop searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewShop({ searchParams }: { searchParams: PageProps<"/shops/new">["searchParams"] }) {
  // Opened from the delivery form ("+ New shop"): go back to the delivery afterwards.
  const forDelivery = first(await searchParams, "then") === "delivery";
  const back = forDelivery ? { href: "/deliveries/new", label: "New delivery" } : { href: "/shops", label: "All shops" };
  return (
    <>
      <PageIntro back={back} description={forDelivery ? "After saving you'll return to the delivery with this shop selected." : undefined} />
      <PageHeading>New shop</PageHeading>
      <Card>
        <CardContent>
          <ContactForm
            action={createShop}
            sections={SHOP_SECTIONS}
            initial={{}}
            isActive
            statusDescription="Inactive shops keep their invoices and balances but aren't offered for new deliveries."
            submitLabel={forDelivery ? "Create shop and continue" : "Create shop"}
            cancelHref={back.href}
            hidden={forDelivery ? { then: "delivery" } : undefined}
          />
        </CardContent>
      </Card>
    </>
  );
}
