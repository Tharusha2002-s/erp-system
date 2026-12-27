import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PartyChooser } from "@/components/finance/parts";
import { PaymentForm } from "@/components/finance/payment-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { createSupplierPayment } from "@/lib/finance/other-actions";
import { chooseSuppliers, getSupplierAccount, periodOf } from "@/lib/finance/queries";
import { formatMoney } from "@/lib/format";
import { first } from "@/lib/list-params";

export const metadata: Metadata = { title: "Pay a supplier" };

export default function PaySupplierPage({ searchParams }: PageProps<"/payments/pay-supplier">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <PaySupplier searchParams={searchParams} />
    </Suspense>
  );
}

async function PaySupplier({ searchParams }: { searchParams: PageProps<"/payments/pay-supplier">["searchParams"] }) {
  const raw = await searchParams;
  const supplierId = first(raw, "supplier");
  const [{ currency }, { today }] = await Promise.all([getBusinessContext(), periodOf({})]);
  if (!supplierId) {
    const q = first(raw, "q").normalize("NFC").trim().slice(0, 100);
    const suppliers = await chooseSuppliers(q);
    return (
      <div className="flex flex-col gap-5">
        <PageIntro back={{ href: "/payments/supplier-payments", label: "Supplier payments" }} />
        <PageHeading>Pay a supplier</PageHeading>
        <PartyChooser
          title="Choose the supplier"
          description="Suppliers you owe money, highest balance first."
          query={q}
          action="/payments/pay-supplier"
          rows={suppliers.map((s) => ({
            id: s.id,
            name: s.name,
            detail: `${s.openPurchases} open purchase${s.openPurchases === 1 ? "" : "s"}${Number(s.openingOutstanding) > 0 ? " · opening balance" : ""}`,
            outstanding: s.outstanding,
          }))}
          hrefFor={(id) => `/payments/pay-supplier?supplier=${id}`}
          emptyText={q ? "No supplier with a balance matches." : "You don't owe any supplier right now."}
          currency={currency}
        />
      </div>
    );
  }
  const account = await getSupplierAccount(supplierId);
  if (!account) notFound();
  const open = account.purchases.filter((p) => Number(p.outstanding) > 0);
  // What was owed before the ERP (T124) is listed first: it is the oldest debt.
  const opening = account.opening.current && Number(account.opening.current.outstanding) > 0 ? account.opening.current : null;
  const items = [
    ...(opening
      ? [{ key: `opening:${opening.id}`, number: opening.number, label: "Opening balance", day: opening.date, amount: opening.amount, outstanding: opening.outstanding, href: `/suppliers/${account.supplier.id}` }]
      : []),
    ...open.map((p) => ({ key: p.id, number: p.number, label: "Purchase", day: p.date, amount: p.total, outstanding: p.outstanding, href: `/purchases/${p.id}` })),
  ];
  return (
    <div className="flex flex-col gap-5">
      <PageIntro back={{ href: `/payments/suppliers/${account.supplier.id}`, label: account.supplier.name }} />
      <PageHeading>Pay {account.supplier.name}</PageHeading>
      <p className="text-sm text-muted-foreground">
        We owe: <span className="font-semibold text-foreground">{formatMoney(account.balance.outstanding, currency)}</span>
      </p>
      <Card>
        <CardContent>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing is owed to this supplier.</p>
          ) : (
            <PaymentForm
              mode="supplier"
              party={{ id: account.supplier.id, name: account.supplier.name, outstanding: account.balance.outstanding }}
              items={items}
              requestId={randomUUID()}
              today={today}
              currency={currency}
              action={createSupplierPayment}
              cancelHref={`/payments/suppliers/${account.supplier.id}`}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
