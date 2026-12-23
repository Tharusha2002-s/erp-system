import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SHOP_SECTIONS } from "@/components/master-data/contact-configs";
import { ContactForm } from "@/components/master-data/contact-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { updateShop } from "@/lib/master-data/shop-actions";
import { getShop } from "@/lib/master-data/shops";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Edit shop" };

export default function EditShopPage({ params }: PageProps<"/shops/[id]/edit">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <EditShopForm params={params} />
      </Suspense>
    </div>
  );
}

async function EditShopForm({ params }: { params: PageProps<"/shops/[id]/edit">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const shop = await getShop(id);
  if (!shop) notFound();
  return (
    <>
      <PageIntro back={{ href: `/shops/${id}`, label: shop.name }} />
      <PageHeading>Edit shop</PageHeading>
      <Card>
        <CardContent>
          <ContactForm
            action={updateShop.bind(null, id)}
            sections={SHOP_SECTIONS}
            initial={{
              name: shop.name,
              ownerName: shop.ownerName ?? "",
              phone: shop.phone ?? "",
              email: shop.email ?? "",
              address: shop.address ?? "",
              city: shop.city ?? "",
              notes: shop.notes ?? "",
            }}
            isActive={shop.isActive}
            statusDescription="Inactive shops keep their invoices and balances but aren't offered for new deliveries."
            submitLabel="Save changes"
            cancelHref={`/shops/${id}`}
          />
        </CardContent>
      </Card>
    </>
  );
}
