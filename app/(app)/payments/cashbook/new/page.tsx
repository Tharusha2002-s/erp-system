import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { CashEntryForm } from "@/components/finance/simple-forms";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { createCashbookEntry } from "@/lib/finance/other-actions";
import { listCashbook, periodOf } from "@/lib/finance/queries";

export const metadata: Metadata = { title: "Manual cashbook entry" };

export default function NewCashEntryPage() {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <NewEntry />
    </Suspense>
  );
}

async function NewEntry() {
  const [{ today }, book] = await Promise.all([periodOf({}), listCashbook({ q: "", direction: "", type: "OPENING_BALANCE", method: "", from: "", to: "", page: 1 }, 1)]);
  return (
    <div className="flex flex-col gap-5">
      <PageIntro back={{ href: "/payments/cashbook", label: "Cashbook" }} />
      <PageHeading>Manual cashbook entry</PageHeading>
      <Card>
        <CardContent>
          <CashEntryForm action={createCashbookEntry} requestId={randomUUID()} today={today} hasOpening={book.hasOpening} />
        </CardContent>
      </Card>
    </div>
  );
}
