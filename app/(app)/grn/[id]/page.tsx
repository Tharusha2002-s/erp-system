import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GrnActions } from "@/components/grn/grn-actions";
import { GrnDocument } from "@/components/grn/grn-document";
import { DetailHeader, DetailSkeleton } from "@/components/page-parts";
import { GrnStatusBadge } from "@/components/status-badge";
import { getLetterhead } from "@/lib/business-context";
import { formatDateTime } from "@/lib/format";
import { getGrn } from "@/lib/grn/queries";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "GRN" };

export default function GrnDetailPage({ params }: PageProps<"/grn/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <GrnDetail params={params} />
      </Suspense>
    </div>
  );
}

async function GrnDetail({ params }: { params: PageProps<"/grn/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [grn, letterhead] = await Promise.all([getGrn(id), getLetterhead()]);
  if (!grn) notFound();

  const confirmed = grn.status === "CONFIRMED";
  const blocked = confirmed && grn.voidBlockedBy.length > 0;

  return (
    <>
      <div className="print:hidden">
        <DetailHeader
          back={{ href: "/grn", label: "All GRNs" }}
          title={grn.number}
          badge={<GrnStatusBadge status={grn.status} />}
          subtitle={
            <p className="text-sm text-muted-foreground">
              <Link href={`/purchases/${grn.purchase.id}`} className="hover:underline">
                {grn.purchase.number}
              </Link>{" "}
              · {grn.supplier.name} · received {formatDateTime(grn.receivedAt, grn.timezone)}
            </p>
          }
          actions={
            <GrnActions
              id={grn.id}
              number={grn.number}
              canVoid={confirmed && !blocked}
              voidBlockedReason={
                blocked ? `Stock in batch ${grn.voidBlockedBy.join(", ")} has been delivered or adjusted since this GRN, so it can't be voided until those stock changes are reversed.` : null
              }
            />
          }
        />
      </div>
      <GrnDocument grn={grn} letterhead={letterhead} />
    </>
  );
}
