import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban } from "lucide-react";
import { DeliveryForm } from "@/components/deliveries/delivery-form";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Button } from "@/components/ui/button";
import { updateDelivery } from "@/lib/deliveries/actions";
import { getDeliveryEditContext } from "@/lib/deliveries/queries";

export const metadata: Metadata = { title: "Edit order" };

/**
 * An order waiting for delivery (T134): change it and/or collect the payment and complete its
 * delivery. A delivered invoice (T121): the same form, filled in, saving a new revision.
 */
export default function EditDeliveryPage({ params }: PageProps<"/deliveries/[id]/edit">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <Suspense fallback={<DetailSkeleton />}>
        <EditDelivery params={params} />
      </Suspense>
    </div>
  );
}

async function EditDelivery({ params }: { params: PageProps<"/deliveries/[id]/edit">["params"] }) {
  const { id } = await params;
  const context = await getDeliveryEditContext(id);
  if (!context) notFound();
  if (context.voided) {
    return (
      <>
        <PageIntro back={{ href: `/deliveries/${context.id}`, label: context.number }} />
        <PageHeading>Edit {context.number}</PageHeading>
        <div className="flex items-start gap-3 rounded-xl border bg-muted/40 px-4 py-3 text-sm" data-testid="edit-voided">
          <Ban className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="flex flex-col gap-2">
            <p>
              {context.number} has been {context.order ? "cancelled" : "voided"}, so it can&apos;t be changed. Its stock is already back in the batches.
            </p>
            <Button asChild variant="outline" className="h-9 w-fit px-3">
              <Link href={`/orders/new?from=${context.id}`}>Copy to new order</Link>
            </Button>
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <PageIntro back={{ href: `/deliveries/${context.invoice.id}`, label: context.invoice.orderNumber ?? context.invoice.number }} />
      <PageHeading>{context.invoice.pending ? `Order ${context.invoice.orderNumber}: change or deliver` : `Edit ${context.invoice.number}`}</PageHeading>
      <DeliveryForm action={updateDelivery} requestId="" today={context.today} currency={context.currency} prefill={context.prefill} edit={context.invoice} />
    </>
  );
}
