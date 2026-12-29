import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ReceiptPrinter } from "@/components/deliveries/receipt-printer";
import { DetailSkeleton } from "@/components/page-parts";
import { getOrderConfirmation } from "@/lib/orders/queries";
import { orderReceiptDataOf } from "@/lib/printing/receipt-data";

export const metadata: Metadata = { title: "Order confirmation (thermal)" };

/** The order confirmation on the thermal printer (58 / 80 mm, RawBT): what was ordered, nothing owed. */
export default function OrderReceiptPage({ params }: PageProps<"/orders/[id]/receipt">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Receipt params={params} />
      </Suspense>
    </div>
  );
}

async function Receipt({ params }: { params: PageProps<"/orders/[id]/receipt">["params"] }) {
  const { id } = await params;
  const order = await getOrderConfirmation(id);
  if (!order) notFound();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/orders/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back to {order.number}
        </Link>
        <Link href={`/orders/${id}/confirmation`} className="text-sm text-muted-foreground hover:text-foreground hover:underline">
          A4 order confirmation (office printer / PDF) →
        </Link>
      </div>
      <ReceiptPrinter data={orderReceiptDataOf(order)} />
    </>
  );
}
