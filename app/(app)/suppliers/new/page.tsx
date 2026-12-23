import type { Metadata } from "next";
import { SUPPLIER_SECTIONS } from "@/components/master-data/contact-configs";
import { ContactForm } from "@/components/master-data/contact-form";
import { PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { createSupplier } from "@/lib/master-data/supplier-actions";

export const metadata: Metadata = { title: "New supplier" };

export default function NewSupplierPage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageIntro back={{ href: "/suppliers", label: "All suppliers" }} />
      <PageHeading>New supplier</PageHeading>
      <Card>
        <CardContent>
          <ContactForm
            action={createSupplier}
            sections={SUPPLIER_SECTIONS}
            initial={{}}
            isActive
            statusDescription="Inactive suppliers keep their history but aren't offered for new purchases."
            submitLabel="Create supplier"
            cancelHref="/suppliers"
          />
        </CardContent>
      </Card>
    </div>
  );
}
