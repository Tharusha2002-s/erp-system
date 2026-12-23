import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { ExpenseForm } from "@/components/finance/simple-forms";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { createExpense } from "@/lib/finance/other-actions";
import { listExpenseCategories, periodOf } from "@/lib/finance/queries";

export const metadata: Metadata = { title: "New expense" };

export default function NewExpensePage() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <NewExpense />
      </Suspense>
    </div>
  );
}

async function NewExpense() {
  const [categories, { today }] = await Promise.all([listExpenseCategories(), periodOf({})]);
  const active = categories.filter((c) => c.isActive);
  return (
    <>
      <PageIntro back={{ href: "/expenses", label: "Expenses" }} />
      <PageHeading>New expense</PageHeading>
      <Card>
        <CardContent>
          {active.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              There are no active expense categories yet.{" "}
              <Link href="/expenses/categories" className="font-medium text-foreground hover:underline">
                Add categories
              </Link>{" "}
              first.
            </p>
          ) : (
            <ExpenseForm action={createExpense} categories={active.map((c) => ({ id: c.id, name: c.name }))} requestId={randomUUID()} today={today} />
          )}
        </CardContent>
      </Card>
    </>
  );
}
