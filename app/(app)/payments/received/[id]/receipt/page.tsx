import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PaymentReceipt } from "@/components/finance/documents";
import { PrintButton } from "@/components/inventory/print-button";
import { DetailSkeleton } from "@/components/page-parts";
import { getShopPayment } from "@/lib/finance/queries";

export const metadata: Metadata = { title: "Payment receipt" };

export default function ReceiptPage({ params }: PageProps<"/payments/received/[id]/receipt">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Receipt params={params} />
      </Suspense>
    </div>
  );
}

async function Receipt({ params }: { params: PageProps<"/payments/received/[id]/receipt">["params"] }) {
  const { id } = await params;
  const payment = await getShopPayment(id);
  if (!payment) notFound();
  return (
    <>
      <div className="flex items-center justify-between gap-3 print:hidden">
        <Link href={`/payments/received/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back to {payment.number}
        </Link>
        <PrintButton />
      </div>
      <PaymentReceipt payment={payment} />
    </>
  );
}
