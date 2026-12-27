import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { io } from "next/cache";
import { SUPPLIER_SECTIONS, openingBalanceSection } from "@/components/master-data/contact-configs";
import { ContactForm } from "@/components/master-data/contact-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { createSupplier } from "@/lib/master-data/supplier-actions";

export const metadata: Metadata = { title: "New supplier" };

export default function NewSupplierPage({ searchParams }: PageProps<"/suppliers/new">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageIntro back={{ href: "/suppliers", label: "All suppliers" }} />
      <PageHeading>New supplier</PageHeading>
      <Suspense fallback={<DetailSkeleton />}>
        <NewSupplier searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewSupplier({ searchParams }: { searchParams: PageProps<"/suppliers/new">["searchParams"] }) {
  // Rendered per request: each form gets its own request id (a retried save creates the supplier once).
  await searchParams;
  await io();
  return (
    <Card>
      <CardContent>
        <ContactForm
          action={createSupplier}
          sections={[...SUPPLIER_SECTIONS, openingBalanceSection("supplier")]}
          initial={{}}
          isActive
          statusDescription="Inactive suppliers keep their history but aren't offered for new purchases."
          submitLabel="Create supplier"
          cancelHref="/suppliers"
          hidden={{ requestId: randomUUID() }}
        />
      </CardContent>
    </Card>
  );
}
