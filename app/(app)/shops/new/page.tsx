import type { Metadata } from "next";
import { SHOP_SECTIONS } from "@/components/master-data/contact-configs";
import { ContactForm } from "@/components/master-data/contact-form";
import { PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { createShop } from "@/lib/master-data/shop-actions";

export const metadata: Metadata = { title: "New shop" };

export default function NewShopPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageIntro back={{ href: "/shops", label: "All shops" }} />
      <PageHeading>New shop</PageHeading>
      <Card>
        <CardContent>
          <ContactForm
            action={createShop}
            sections={SHOP_SECTIONS}
            initial={{}}
            isActive
            statusDescription="Inactive shops keep their invoices and balances but aren't offered for new deliveries."
            submitLabel="Create shop"
            cancelHref="/shops"
          />
        </CardContent>
      </Card>
    </div>
  );
}
