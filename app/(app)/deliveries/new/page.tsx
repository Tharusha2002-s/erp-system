import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { DeliveryForm } from "@/components/deliveries/delivery-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { createDelivery } from "@/lib/deliveries/actions";
import { getDeliveryFormContext } from "@/lib/deliveries/queries";
import { first } from "@/lib/list-params";
import { getOrderDeliveryPrefill } from "@/lib/orders/queries";

export const metadata: Metadata = { title: "New delivery" };

export default function NewDeliveryPage({ searchParams }: PageProps<"/deliveries/new">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <Suspense fallback={<DetailSkeleton />}>
        <NewDelivery searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewDelivery({ searchParams }: { searchParams: PageProps<"/deliveries/new">["searchParams"] }) {
  const raw = await searchParams;
  const orderId = first(raw, "order");
  const { today, currency, prefill } = await getDeliveryFormContext({ shopId: first(raw, "shop"), fromId: first(raw, "from") });

  // T132: delivering a collected order (second visit).
  if (orderId) {
    const fromOrder = await getOrderDeliveryPrefill(orderId);
    if (!fromOrder) {
      return (
        <>
          <PageIntro back={{ href: "/orders", label: "Orders" }} />
          <PageHeading>Deliver order</PageHeading>
          <p className="rounded-xl border bg-card px-4 py-3 text-sm" data-testid="order-not-deliverable">
            This order can&apos;t be delivered: it was cancelled, is already delivered, or its shop is inactive.{" "}
            <Link href={`/orders/${orderId}`} className="font-medium underline underline-offset-2">
              Open the order
            </Link>
          </p>
        </>
      );
    }
    return (
      <>
        <PageIntro back={{ href: `/orders/${fromOrder.order.id}`, label: fromOrder.order.number }} />
        <PageHeading>Deliver order {fromOrder.order.number}</PageHeading>
        {/* A fresh one-time id per visit: resubmitting this form can't deliver twice. Keyed by the
            order: arriving from a plain new delivery (same page, ?order= added) starts a fresh form. */}
        <DeliveryForm
          key={`order-${fromOrder.order.id}`}
          action={createDelivery}
          requestId={randomUUID()}
          today={today}
          currency={currency}
          prefill={fromOrder.prefill}
          order={fromOrder.order}
        />
      </>
    );
  }

  return (
    <>
      <PageIntro back={{ href: "/deliveries", label: "Deliveries" }} />
      <PageHeading>New delivery</PageHeading>
      {/* A fresh one-time id per visit: resubmitting this form can't deliver twice. */}
      <DeliveryForm key="new" action={createDelivery} requestId={randomUUID()} today={today} currency={currency} prefill={prefill} />
    </>
  );
}
