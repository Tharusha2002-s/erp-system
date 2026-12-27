import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PartyChooser } from "@/components/finance/parts";
import { PaymentForm } from "@/components/finance/payment-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { chooseShops, getShopForFinance, periodOf } from "@/lib/finance/queries";
import { createShopPayment } from "@/lib/finance/shop-actions";
import { formatMoney } from "@/lib/format";
import { first } from "@/lib/list-params";

export const metadata: Metadata = { title: "Record shop payment" };

export default function CollectPage({ searchParams }: PageProps<"/payments/collect">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Collect searchParams={searchParams} />
    </Suspense>
  );
}

async function Collect({ searchParams }: { searchParams: PageProps<"/payments/collect">["searchParams"] }) {
  const raw = await searchParams;
  const shopId = first(raw, "shop");
  const [{ currency }, { today }] = await Promise.all([getBusinessContext(), periodOf({})]);
  if (!shopId) {
    const q = first(raw, "q").normalize("NFC").trim().slice(0, 100);
    const shops = await chooseShops(q, true);
    return (
      <div className="flex flex-col gap-5">
        <PageIntro back={{ href: "/payments/received", label: "Shop payments" }} />
        <PageHeading>Record shop payment</PageHeading>
        <PartyChooser
          title="Choose the shop"
          description="Shops that owe money, highest balance first."
          query={q}
          action="/payments/collect"
          rows={shops.map((s) => ({ id: s.id, name: s.name, detail: `${s.openItems} open item${s.openItems === 1 ? "" : "s"}${s.city ? ` · ${s.city}` : ""}`, outstanding: s.outstanding }))}
          hrefFor={(id) => `/payments/collect?shop=${id}`}
          emptyText={q ? "No shop with a balance matches." : "No shop owes anything right now."}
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
      <PageHeading>Record payment from {data.shop.name}</PageHeading>
      <p className="text-sm text-muted-foreground" data-testid="collect-balance">
        Outstanding: <span className="font-semibold text-foreground">{formatMoney(data.balance.outstanding, currency)}</span>
      </p>
      <Card>
        <CardContent>
          {data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">This shop has nothing outstanding, so there is nothing to pay.</p>
          ) : (
            <PaymentForm
              mode="shop"
              party={{ id: data.shop.id, name: data.shop.name, outstanding: data.balance.outstanding }}
              items={data.items.map((i) => ({
                key: `${i.kind}:${i.id}`,
                number: i.number,
                label: i.kind === "invoice" ? "Invoice" : i.opening ? "Opening balance" : "Balance increase",
                day: i.day,
                amount: i.amount,
                outstanding: i.outstanding,
                href: i.kind === "invoice" ? `/deliveries/${i.id}` : `/payments/adjustments/${i.id}`,
              }))}
              requestId={randomUUID()}
              today={today}
              currency={currency}
              action={createShopPayment}
              cancelHref={`/payments/shops/${data.shop.id}`}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
