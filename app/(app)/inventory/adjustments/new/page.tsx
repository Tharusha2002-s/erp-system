import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, PackageSearch } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { AdjustmentForm } from "@/components/inventory/adjustment-form";
import { Qty } from "@/components/inventory/parts";
import { SearchInput } from "@/components/list/list-controls";
import { DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { ActiveBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getBusinessContext } from "@/lib/business-context";
import { createStockAdjustment } from "@/lib/inventory/actions";
import { getAdjustmentContext, listAdjustableProducts } from "@/lib/inventory/queries";
import { first } from "@/lib/list-params";
import { isUuid } from "@/lib/master-data/validation";

export const metadata: Metadata = { title: "Adjust stock" };

export default function NewAdjustmentPage({ searchParams }: PageProps<"/inventory/adjustments/new">) {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <NewAdjustment searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewAdjustment({ searchParams }: { searchParams: PageProps<"/inventory/adjustments/new">["searchParams"] }) {
  const raw = await searchParams;
  const productId = first(raw, "product");
  if (!productId) return <ChooseProduct query={first(raw, "q").normalize("NFC").trim().slice(0, 100)} />;
  if (!isUuid(productId)) notFound();
  const [context, { currency }] = await Promise.all([getAdjustmentContext(productId), getBusinessContext()]);
  if (!context) notFound();
  const batchId = first(raw, "batch");

  return (
    <>
      <PageIntro back={{ href: `/inventory/products/${context.product.id}`, label: context.product.nameEn }} />
      <PageHeading badge={!context.product.isActive ? <ActiveBadge active={false} /> : undefined}>Adjust stock: {context.product.nameEn}</PageHeading>
      <Card>
        <CardContent>
          {context.batches.length === 0 ? (
            <EmptyState
              icon={PackageSearch}
              title="No received stock to adjust"
              description="Stock adjustments change batches that were received through a GRN. Receive this product's purchase first."
            />
          ) : (
            // A fresh one-time id per visit: resubmitting this form can't adjust twice.
            <AdjustmentForm
              product={context.product}
              batches={context.batches}
              initialBatchId={isUuid(batchId) ? batchId : null}
              today={context.today}
              requestId={randomUUID()}
              currency={currency}
              action={createStockAdjustment}
            />
          )}
        </CardContent>
      </Card>
    </>
  );
}

async function ChooseProduct({ query }: { query: string }) {
  const products = await listAdjustableProducts(query);
  return (
    <>
      <PageIntro back={{ href: "/inventory/adjustments", label: "Adjustments" }} description="Choose the product whose stock needs correcting." />
      <PageHeading>Adjust stock</PageHeading>
      <Card>
        <CardHeader>
          <CardTitle>
            <h3>Products with received stock</h3>
          </CardTitle>
          <div className="pt-2">
            <SearchInput label="Search products to adjust" placeholder="Search English or Sinhala name, or code" />
          </div>
        </CardHeader>
        <CardContent className="px-0">
          {products.length === 0 ? (
            <EmptyState
              icon={PackageSearch}
              title={query ? "No matching products" : "No received stock yet"}
              description={query ? "Try another name or code." : "Only stock received through a GRN can be adjusted."}
            />
          ) : (
            <ul className="divide-y border-t" data-testid="adjustable-products">
              {products.map((p) => (
                <li key={p.id}>
                  <Link href={`/inventory/adjustments/new?product=${p.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{p.nameEn}</span>
                      {p.nameSi && (
                        <span className="truncate text-sm text-muted-foreground" lang="si">
                          {p.nameSi}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {[p.sku, `${p.batches} batch${p.batches === 1 ? "" : "es"} in stock`].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-sm">
                      <Qty value={p.available} unit={p.unit} />
                      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
