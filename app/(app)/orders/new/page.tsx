import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { OrderForm } from "@/components/orders/order-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { first } from "@/lib/list-params";
import { createOrder } from "@/lib/orders/actions";
import { getOrderFormContext } from "@/lib/orders/queries";

export const metadata: Metadata = { title: "Collect order" };

/** First visit (T132): collect the shop's order. Nothing is sold, taken or paid yet. */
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
  const { today, currency, shop } = await getOrderFormContext({ shopId: first(raw, "shop") });
  return (
    <>
      <PageIntro back={{ href: "/orders", label: "Orders" }} />
      <PageHeading>Collect order</PageHeading>
      {/* A fresh one-time id per visit: resubmitting this form can't create the order twice. */}
      <OrderForm action={createOrder} requestId={randomUUID()} today={today} currency={currency} shop={shop} />
    </>
  );
}
