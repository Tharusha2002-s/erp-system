import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { SupplierVoucher } from "@/components/finance/documents";
import { PrintButton } from "@/components/inventory/print-button";
import { DetailSkeleton } from "@/components/page-parts";
import { getSupplierPayment } from "@/lib/finance/queries";

export const metadata: Metadata = { title: "Payment voucher" };

export default function VoucherPage({ params }: PageProps<"/payments/supplier-payments/[id]/voucher">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Voucher params={params} />
      </Suspense>
    </div>
  );
}

async function Voucher({ params }: { params: PageProps<"/payments/supplier-payments/[id]/voucher">["params"] }) {
  const { id } = await params;
  const payment = await getSupplierPayment(id);
  if (!payment) notFound();
  return (
    <>
      <div className="flex items-center justify-between gap-3 print:hidden">
        <Link href={`/payments/supplier-payments/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back to {payment.number}
        </Link>
        <PrintButton />
      </div>
      <SupplierVoucher payment={payment} />
    </>
  );
}
