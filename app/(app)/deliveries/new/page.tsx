import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { DeliveryForm } from "@/components/deliveries/delivery-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { createDelivery } from "@/lib/deliveries/actions";
import { getDeliveryFormContext } from "@/lib/deliveries/queries";
import { first } from "@/lib/list-params";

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
  const { today, currency, prefill } = await getDeliveryFormContext({ shopId: first(raw, "shop"), fromId: first(raw, "from") });
  return (
    <>
      <PageIntro back={{ href: "/deliveries", label: "Deliveries" }} />
      <PageHeading>New delivery</PageHeading>
      {/* A fresh one-time id per visit: resubmitting this form can't deliver twice. */}
      <DeliveryForm action={createDelivery} requestId={randomUUID()} today={today} currency={currency} prefill={prefill} />
    </>
  );
}
