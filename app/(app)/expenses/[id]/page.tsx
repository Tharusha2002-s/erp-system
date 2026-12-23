import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Ban } from "lucide-react";
import { Money } from "@/components/finance/parts";
import { ReasonDialog } from "@/components/finance/reason-dialog";
import { DetailHeader, DetailList, DetailSkeleton } from "@/components/page-parts";
import { RecordStatusBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { voidExpense } from "@/lib/finance/other-actions";
import { getExpense } from "@/lib/finance/queries";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import { formatCalendarDate, formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Expense" };

export default function ExpensePage({ params }: PageProps<"/expenses/[id]">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

async function Detail({ params }: { params: PageProps<"/expenses/[id]">["params"] }) {
  const { id } = await params;
  const [e, { currency, timezone }] = await Promise.all([getExpense(id), getBusinessContext()]);
  if (!e) notFound();
  return (
    <>
      <DetailHeader
        back={{ href: "/expenses", label: "Expenses" }}
        title={e.expenseNumber}
        badge={<RecordStatusBadge status={e.status} />}
        subtitle={
          <p className="text-sm text-muted-foreground">
            {e.category.name} · {formatCalendarDate(e.date)} · recorded {formatDateTime(e.createdAt, timezone)} by {e.createdBy.name}
          </p>
        }
        actions={
          e.status === "POSTED" ? (
            <ReasonDialog
              id={e.id}
              action={voidExpense}
              trigger="Void expense"
              icon={<Ban aria-hidden />}
              title={`Void ${e.expenseNumber}?`}
              description="The expense stays on record marked VOID and its cashbook entry is reversed with a money-in entry. This can't be undone; record a new expense if the amount was wrong."
              confirmLabel="Void expense"
              keepLabel="Keep expense"
            />
          ) : undefined
        }
      />
      {e.voided && (
        <p className="rounded-xl border bg-muted/40 px-4 py-3 text-sm" data-testid="expense-voided">
          Voided {formatDateTime(e.voided.at, timezone)} by {e.voided.by}. Reason: {e.voided.reason}
        </p>
      )}
      <Card>
        <CardContent>
          <DetailList
            items={[
              { label: "Amount", value: <Money value={e.amount} currency={currency} className="text-lg font-semibold" testId="expense-amount" /> },
              { label: "Category", value: e.category.name },
              { label: "Description", value: e.description, wide: true },
              { label: "Paid to", value: e.payee },
              { label: "Method", value: PAYMENT_METHOD_LABEL[e.method] },
              { label: "Reference", value: e.reference },
              { label: "Notes", value: e.notes, wide: true },
            ]}
          />
        </CardContent>
      </Card>
    </>
  );
}
