import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { io } from "next/cache";
import { SHOP_SECTIONS, openingBalanceSection } from "@/components/master-data/contact-configs";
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
  const then = first(await searchParams, "then");
  const forDelivery = then === "order" || then === "delivery";
  await io(); // rendered per request: each form gets its own request id (a retried save creates the shop once)
  const back = forDelivery ? { href: "/orders/new", label: "Collect order" } : { href: "/shops", label: "All shops" };
  return (
    <>
      <PageIntro back={back} description={forDelivery ? "After saving you'll return to the order with this shop selected." : undefined} />
      <PageHeading>New shop</PageHeading>
      <Card>
        <CardContent>
          <ContactForm
            action={createShop}
            sections={[...SHOP_SECTIONS, openingBalanceSection("shop")]}
            initial={{}}
            isActive
            statusDescription="Inactive shops keep their invoices and balances but aren't offered for new deliveries."
            submitLabel={forDelivery ? "Create shop and continue" : "Create shop"}
            cancelHref={back.href}
            hidden={{ requestId: randomUUID(), ...(forDelivery ? { then: "order" } : {}) }}
          />
        </CardContent>
      </Card>
    </>
  );
}
