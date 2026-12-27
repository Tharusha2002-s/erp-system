import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OpeningBalanceForm } from "@/components/finance/opening-balance-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { addSupplierOpeningBalance } from "@/lib/finance/opening-actions";
import { formatMoney } from "@/lib/format";
import { getSupplier } from "@/lib/master-data/suppliers";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Supplier opening balance" };

export default function SupplierOpeningBalancePage({ params }: PageProps<"/suppliers/[id]/opening-balance">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <SupplierOpening params={params} />
      </Suspense>
    </div>
  );
}

async function SupplierOpening({ params }: { params: PageProps<"/suppliers/[id]/opening-balance">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [supplier, { currency }] = await Promise.all([getSupplier(id), getBusinessContext()]);
  if (!supplier) notFound();
  const current = supplier.opening.current;
  return (
    <>
      <PageIntro back={{ href: `/suppliers/${supplier.id}`, label: supplier.name }} description="What you already owed this supplier before you started using the ERP." />
      <PageHeading>Opening balance: {supplier.name}</PageHeading>
      <Card>
        <CardContent>
          {current ? (
            <p className="text-sm" data-testid="opening-exists">
              This supplier already has an opening balance of {formatMoney(current.amount, currency)} ({current.number}). To change it, void that one on the
              supplier&apos;s page first (only while nothing has been paid against it), then add the correct amount here.
            </p>
          ) : (
            <OpeningBalanceForm party="supplier" action={addSupplierOpeningBalance.bind(null, supplier.id)} requestId={randomUUID()} cancelHref={`/suppliers/${supplier.id}`} />
          )}
        </CardContent>
      </Card>
    </>
  );
}
