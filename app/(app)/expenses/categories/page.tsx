import { Suspense } from "react";
import type { Metadata } from "next";
import { CategoryManager } from "@/components/finance/simple-forms";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { listExpenseCategories } from "@/lib/finance/queries";

export const metadata: Metadata = { title: "Expense categories" };

export default function ExpenseCategoriesPage() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageIntro back={{ href: "/expenses", label: "Expenses" }} description="Group expenses for reports. Inactive categories keep their history but can't be chosen for new expenses." />
      <PageHeading>Expense categories</PageHeading>
      <Suspense fallback={<DetailSkeleton />}>
        <Categories />
      </Suspense>
    </div>
  );
}

async function Categories() {
  const [categories, { currency }] = await Promise.all([listExpenseCategories(), getBusinessContext()]);
  return (
    <Card>
      <CardContent>
        <CategoryManager categories={categories} currency={currency} />
      </CardContent>
    </Card>
  );
}
