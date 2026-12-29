import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { DeliveryList } from "@/components/deliveries/delivery-list";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Invoices" };

export default function InvoicesPage({ searchParams }: PageProps<"/invoices">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Shop invoices: one per order, with what has been paid and what is still outstanding (an order joins it when delivered). Filter by shop or product for its history."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/orders/new">
              <Plus aria-hidden />
              Collect order
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/invoices">["searchParams"] }) {
  return <DeliveryList raw={await searchParams} mode="invoices" />;
}
