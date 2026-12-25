import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ReceiptPrinter } from "@/components/deliveries/receipt-printer";
import { DetailSkeleton } from "@/components/page-parts";
import { getCustomerInvoice } from "@/lib/deliveries/queries";
import { receiptDataOf } from "@/lib/printing/receipt-data";

export const metadata: Metadata = { title: "Receipt" };

/** The shop's thermal receipt (58 / 80 mm). Built only from shop-facing data. */
export default function ReceiptPage({ params }: PageProps<"/deliveries/[id]/receipt">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Receipt params={params} />
      </Suspense>
    </div>
  );
}

async function Receipt({ params }: { params: PageProps<"/deliveries/[id]/receipt">["params"] }) {
  const { id } = await params;
  const invoice = await getCustomerInvoice(id);
  if (!invoice) notFound();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/deliveries/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back to {invoice.number}
        </Link>
        <Link href={`/deliveries/${id}/invoice`} className="text-sm text-muted-foreground hover:text-foreground hover:underline">
          A4 invoice (office printer / PDF) →
        </Link>
      </div>
      <ReceiptPrinter data={receiptDataOf(invoice)} />
    </>
  );
}
