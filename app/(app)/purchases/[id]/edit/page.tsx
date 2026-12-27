import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { PurchaseDetailsForm } from "@/components/purchases/purchase-details-form";
import { PurchaseForm } from "@/components/purchases/purchase-form";
import { PurchaseStatusBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { savePurchase, updatePurchaseDetails } from "@/lib/purchases/actions";
import { getPurchase, getPurchaseForEdit, getPurchaseFormOptions } from "@/lib/purchases/queries";
import { canEditDetails, canEditLines } from "@/lib/purchases/rules";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Edit purchase" };

export default function EditPurchasePage({ params }: PageProps<"/purchases/[id]/edit">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <EditPurchase params={params} />
      </Suspense>
    </div>
  );
}

async function EditPurchase({ params }: { params: PageProps<"/purchases/[id]/edit">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [purchase, editable] = await Promise.all([getPurchase(id), getPurchaseForEdit(id)]);
  if (!purchase || !editable) notFound();

  const lines = canEditLines(purchase.facts);
  const details = canEditDetails(purchase.facts);
  const header = (
    <>
      <PageIntro back={{ href: `/purchases/${id}`, label: purchase.number }} />
      <PageHeading badge={<PurchaseStatusBadge status={purchase.status} />}>Edit {purchase.number}</PageHeading>
    </>
  );

  if (lines.allowed) {
    const { suppliers, today } = await getPurchaseFormOptions(editable.supplierId);
    return (
      <>
        {header}
        <Card>
          <CardContent>
            <PurchaseForm
              mode={purchase.status === "ORDERED" ? "edit-ordered" : "edit-draft"}
              action={savePurchase.bind(null, id)}
              suppliers={suppliers}
              today={today}
              cancelHref={`/purchases/${id}`}
              initial={{
                supplierId: editable.supplierId,
                purchaseDate: editable.purchaseDate,
                supplierInvoiceRef: editable.supplierInvoiceRef,
                notes: editable.notes,
                paid: editable.paid,
                alreadyPaid: editable.alreadyPaid,
                lines: editable.lines,
              }}
            />
          </CardContent>
        </Card>
      </>
    );
  }

  if (details.allowed) {
    return (
      <>
        {header}
        <Card>
          <CardContent>
            <PurchaseDetailsForm
              action={updatePurchaseDetails.bind(null, id)}
              initial={{ supplierInvoiceRef: editable.supplierInvoiceRef, notes: editable.notes }}
              reason={lines.allowed ? null : lines.reason}
              cancelHref={`/purchases/${id}`}
            />
          </CardContent>
        </Card>
      </>
    );
  }

  return (
    <>
      {header}
      <p className="text-sm text-muted-foreground">{details.allowed ? "" : details.reason}</p>
    </>
  );
}
