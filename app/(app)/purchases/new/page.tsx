import { Suspense } from "react";
import type { Metadata } from "next";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { PurchaseForm } from "@/components/purchases/purchase-form";
import { Card, CardContent } from "@/components/ui/card";
import { first } from "@/lib/list-params";
import { savePurchase } from "@/lib/purchases/actions";
import { getPurchaseFormOptions } from "@/lib/purchases/queries";

export const metadata: Metadata = { title: "New purchase" };

export default function NewPurchasePage({ searchParams }: PageProps<"/purchases/new">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageIntro back={{ href: "/purchases", label: "All purchases" }} />
      <PageHeading>New purchase</PageHeading>
      <Suspense fallback={<DetailSkeleton />}>
        <NewPurchaseForm searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewPurchaseForm({ searchParams }: { searchParams: PageProps<"/purchases/new">["searchParams"] }) {
  const [{ suppliers, today }, raw] = await Promise.all([getPurchaseFormOptions(), searchParams]);
  // "New purchase" from a supplier page preselects that supplier (if active).
  const requested = first(raw, "supplier");
  const supplierId = suppliers.some((s) => s.id === requested && s.isActive) ? requested : "";
  return (
    <Card>
      <CardContent>
        <PurchaseForm
          mode="create"
          action={savePurchase.bind(null, null)}
          suppliers={suppliers}
          today={today}
          cancelHref="/purchases"
          initial={{ supplierId, purchaseDate: today, supplierInvoiceRef: "", notes: "", paid: "0.00", lines: [] }}
        />
      </CardContent>
    </Card>
  );
}
