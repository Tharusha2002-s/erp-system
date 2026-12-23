import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SUPPLIER_SECTIONS } from "@/components/master-data/contact-configs";
import { ContactForm } from "@/components/master-data/contact-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { updateSupplier } from "@/lib/master-data/supplier-actions";
import { getSupplier } from "@/lib/master-data/suppliers";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Edit supplier" };

export default function EditSupplierPage({ params }: PageProps<"/suppliers/[id]/edit">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <EditSupplierForm params={params} />
      </Suspense>
    </div>
  );
}

async function EditSupplierForm({ params }: { params: PageProps<"/suppliers/[id]/edit">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const supplier = await getSupplier(id);
  if (!supplier) notFound();
  return (
    <>
      <PageIntro back={{ href: `/suppliers/${id}`, label: supplier.name }} />
      <PageHeading>Edit supplier</PageHeading>
      <Card>
        <CardContent>
          <ContactForm
            action={updateSupplier.bind(null, id)}
            sections={SUPPLIER_SECTIONS}
            initial={{
              name: supplier.name,
              registrationNo: supplier.registrationNo ?? "",
              contactPerson: supplier.contactPerson ?? "",
              phone: supplier.phone ?? "",
              email: supplier.email ?? "",
              address: supplier.address ?? "",
              notes: supplier.notes ?? "",
            }}
            isActive={supplier.isActive}
            statusDescription="Inactive suppliers keep their history but aren't offered for new purchases."
            submitLabel="Save changes"
            cancelHref={`/suppliers/${id}`}
          />
        </CardContent>
      </Card>
    </>
  );
}
