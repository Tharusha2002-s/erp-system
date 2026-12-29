import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ReceiptText } from "lucide-react";
import { InvoiceDocument } from "@/components/deliveries/invoice-document";
import { PrintButton } from "@/components/inventory/print-button";
import { DetailSkeleton } from "@/components/page-parts";
import { getCustomerInvoice } from "@/lib/deliveries/queries";

export const metadata: Metadata = { title: "Invoice" };

/**
 * The shop's invoice / receipt, ready to print or save as PDF (FR-INV-05).
 * Built ONLY from getCustomerInvoice(), which never reads costs or profit.
 */
export default function InvoicePage({ params }: PageProps<"/deliveries/[id]/invoice">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Invoice params={params} />
      </Suspense>
    </div>
  );
}

async function Invoice({ params }: { params: PageProps<"/deliveries/[id]/invoice">["params"] }) {
  const { id } = await params;
  const invoice = await getCustomerInvoice(id);
  if (!invoice) notFound();
  // T134: an order not yet delivered has its order confirmation, not a sales invoice.
  if (invoice.pending) redirect(`/deliveries/${id}/confirmation`);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/deliveries/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back to {invoice.number}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <p className="hidden text-xs text-muted-foreground sm:block">Shop copy: selling prices only, no costs. A4 paper; for the thermal printer use the receipt.</p>
          <Link href={`/deliveries/${id}/receipt`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted" data-testid="invoice-thermal-link">
            <ReceiptText className="size-4" aria-hidden />
            Thermal receipt (58 mm)
          </Link>
          <PrintButton label="Print A4 / Save PDF" />
        </div>
      </div>
      <InvoiceDocument invoice={invoice} />
    </>
  );
}
