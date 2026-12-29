import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { DeliveryForm } from "@/components/deliveries/delivery-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { collectOrder } from "@/lib/deliveries/actions";
import { getDeliveryFormContext } from "@/lib/deliveries/queries";
import { first } from "@/lib/list-params";

export const metadata: Metadata = { title: "Collect order" };

/**
 * First visit (T134): collect the shop's order from exact batches. Saving it
 * is the sale (stock, revenue, profit from the order date); it joins the
 * shop's outstanding balance when it is delivered.
 */
export default function NewOrderPage({ searchParams }: PageProps<"/orders/new">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <Suspense fallback={<DetailSkeleton />}>
        <NewOrder searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewOrder({ searchParams }: { searchParams: PageProps<"/orders/new">["searchParams"] }) {
  const raw = await searchParams;
  const { today, currency, prefill } = await getDeliveryFormContext({ shopId: first(raw, "shop"), fromId: first(raw, "from") });
  return (
    <>
      <PageIntro back={{ href: "/orders", label: "Pending orders" }} />
      <PageHeading>Collect order</PageHeading>
      {/* A fresh one-time id per visit: resubmitting this form can't save the order twice. */}
      <DeliveryForm key="collect" action={collectOrder} requestId={randomUUID()} today={today} currency={currency} prefill={prefill} />
    </>
  );
}
