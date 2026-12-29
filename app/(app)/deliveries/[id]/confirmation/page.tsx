import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ReceiptText } from "lucide-react";
import { OrderConfirmationDocument } from "@/components/orders/order-confirmation-document";
import { PrintButton } from "@/components/inventory/print-button";
import { DetailSkeleton } from "@/components/page-parts";
import { first } from "@/lib/list-params";
import { getOrderConfirmation, getOrderCosting } from "@/lib/orders/queries";

export const metadata: Metadata = { title: "Order confirmation" };

/**
 * ORDER CONFIRMATION – PENDING DELIVERY, A4 (T134). The shop's copy is built
 * only from getOrderConfirmation (no balance, payment, cost or profit);
 * ?internal=1 adds the owner's costing (batch buying price, batch cost, gross
 * profit), marked INTERNAL COPY.
 */
export default function OrderConfirmationPage({ params, searchParams }: PageProps<"/deliveries/[id]/confirmation">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Confirmation params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Confirmation({ params, searchParams }: Pick<PageProps<"/deliveries/[id]/confirmation">, "params" | "searchParams">) {
  const { id } = await params;
  const internal = first(await searchParams, "internal") === "1";
  const [order, costing] = await Promise.all([getOrderConfirmation(id), internal ? getOrderCosting(id) : null]);
  if (!order) notFound();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/deliveries/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back to {order.number}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <p className="hidden text-xs text-muted-foreground sm:block">
            {internal ? "Internal copy: buying prices and profit. Never give it to the shop." : "Shop copy: no balance, payment or costs."}
          </p>
          <Link
            href={internal ? `/deliveries/${id}/confirmation` : `/deliveries/${id}/confirmation?internal=1`}
            className="inline-flex h-9 items-center rounded-lg border px-3 text-sm font-medium hover:bg-muted"
            data-testid="confirmation-toggle"
          >
            {internal ? "Shop copy" : "Internal copy"}
          </Link>
          {!internal && (
            <Link href={`/deliveries/${id}/receipt?doc=order`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted">
              <ReceiptText className="size-4" aria-hidden />
              Thermal print
            </Link>
          )}
          <PrintButton label="Print A4 / Save PDF" />
        </div>
      </div>
      <OrderConfirmationDocument order={order} costing={costing} />
    </>
  );
}
