import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ReceiptPrinter } from "@/components/deliveries/receipt-printer";
import { DetailSkeleton } from "@/components/page-parts";
import { getCustomerInvoice } from "@/lib/deliveries/queries";
import { first } from "@/lib/list-params";
import { getOrderConfirmation } from "@/lib/orders/queries";
import { orderReceiptDataOf, receiptDataOf } from "@/lib/printing/receipt-data";

export const metadata: Metadata = { title: "Receipt" };

/**
 * The shop's thermal print (58 / 80 mm), built only from shop-facing data:
 * an order waiting for delivery prints its ORDER CONFIRMATION – PENDING
 * DELIVERY (T134; ?doc=order reprints it later), otherwise the sales invoice.
 */
export default function ReceiptPage({ params, searchParams }: PageProps<"/deliveries/[id]/receipt">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Receipt params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Receipt({ params, searchParams }: Pick<PageProps<"/deliveries/[id]/receipt">, "params" | "searchParams">) {
  const { id } = await params;
  const wantOrder = first(await searchParams, "doc") === "order";
  const invoice = await getCustomerInvoice(id);
  if (!invoice) notFound();
  if (invoice.pending || (wantOrder && invoice.orderNumber)) {
    const order = await getOrderConfirmation(id);
    if (!order) notFound();
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <Link href={`/deliveries/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden />
            Back to {order.number}
          </Link>
          <Link href={`/deliveries/${id}/confirmation`} className="text-sm text-muted-foreground hover:text-foreground hover:underline">
            A4 order confirmation →
          </Link>
        </div>
        <ReceiptPrinter data={orderReceiptDataOf(order)} />
      </>
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/deliveries/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back to {invoice.orderNumber ?? invoice.number}
        </Link>
        <Link href={`/deliveries/${id}/invoice`} className="text-sm text-muted-foreground hover:text-foreground hover:underline">
          A4 invoice (office printer / PDF) →
        </Link>
      </div>
      <ReceiptPrinter data={receiptDataOf(invoice)} />
    </>
  );
}
