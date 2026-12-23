import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AdjustmentNote } from "@/components/finance/documents";
import { PrintButton } from "@/components/inventory/print-button";
import { DetailSkeleton } from "@/components/page-parts";
import { getShopAdjustment } from "@/lib/finance/queries";

export const metadata: Metadata = { title: "Adjustment note" };

export default function NotePage({ params }: PageProps<"/payments/adjustments/[id]/note">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <Suspense fallback={<DetailSkeleton />}>
        <Note params={params} />
      </Suspense>
    </div>
  );
}

async function Note({ params }: { params: PageProps<"/payments/adjustments/[id]/note">["params"] }) {
  const { id } = await params;
  const adjustment = await getShopAdjustment(id);
  if (!adjustment) notFound();
  return (
    <>
      <div className="flex items-center justify-between gap-3 print:hidden">
        <Link href={`/payments/adjustments/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden />
          Back to {adjustment.number}
        </Link>
        <PrintButton />
      </div>
      <AdjustmentNote adjustment={adjustment} />
    </>
  );
}
