import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ReceiptText } from "lucide-react";
import { PrintButton } from "@/components/inventory/print-button";
import { OrderConfirmationDocument } from "@/components/orders/order-confirmation-document";
import { DetailSkeleton } from "@/components/page-parts";
import { getOrderConfirmation } from "@/lib/orders/queries";

export const metadata: Metadata = { title: "Order confirmation" };

/** The A4 order confirmation (print / PDF). Shop-facing: no balance, payment, cost or profit. */
export default function OrderConfirmationPage({ params }: PageProps<"/orders/[id]/confirmation">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Confirmation params={params} />
      </Suspense>
    </div>
  );
}

async function Confirmation({ params }: { params: PageProps<"/orders/[id]/confirmation">["params"] }) {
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
        <div className="flex flex-wrap items-center gap-3">
          <Link href={`/orders/${id}/receipt`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted" data-testid="order-thermal-link">
            <ReceiptText className="size-4" aria-hidden />
            Thermal printer
          </Link>
          <PrintButton label="Print A4 / Save PDF" />
        </div>
      </div>
      <OrderConfirmationDocument order={order} />
    </>
  );
}
