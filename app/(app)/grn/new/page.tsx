import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, PackageSearch } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { GrnForm } from "@/components/grn/grn-form";
import { SearchInput } from "@/components/list/list-controls";
import { DetailList, DetailSkeleton, PageHeading, PageIntro } from "@/components/page-parts";
import { PurchaseStatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCalendarDate } from "@/lib/format";
import { confirmGrn } from "@/lib/grn/actions";
import { getPurchaseForReceiving, listReceivablePurchases } from "@/lib/grn/queries";
import { first } from "@/lib/list-params";
import { isUuid } from "@/lib/master-data/validation";
import { canReceive } from "@/lib/purchases/rules";

export const metadata: Metadata = { title: "Receive goods" };

export default function NewGrnPage({ searchParams }: PageProps<"/grn/new">) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <Suspense fallback={<DetailSkeleton />}>
        <NewGrn searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewGrn({ searchParams }: { searchParams: PageProps<"/grn/new">["searchParams"] }) {
  const raw = await searchParams;
  const purchaseId = first(raw, "purchase");
  if (!purchaseId) return <ChoosePurchase query={first(raw, "q")} />;
  if (!isUuid(purchaseId)) notFound();

  const purchase = await getPurchaseForReceiving(purchaseId);
  if (!purchase) notFound();
  const allowed = canReceive(purchase);

  return (
    <>
      <PageIntro back={{ href: `/purchases/${purchase.id}`, label: purchase.number }} />
      <PageHeading badge={<PurchaseStatusBadge status={purchase.status} />}>Receive goods for {purchase.number}</PageHeading>
      <Card>
        <CardContent>
          <DetailList
            items={[
              { label: "Supplier", value: <Link href={`/suppliers/${purchase.supplier.id}`} className="hover:underline">{purchase.supplier.name}</Link> },
              { label: "Purchase date", value: formatCalendarDate(purchase.date) },
              { label: "Contact", value: [purchase.supplier.contactPerson, purchase.supplier.phone].filter(Boolean).join(" · ") || null },
              { label: "Supplier bill", value: purchase.supplierInvoiceRef },
            ]}
          />
        </CardContent>
      </Card>
      {allowed.allowed ? (
        <Card>
          <CardContent>
            {/* A fresh one-time id per visit: resubmitting this form can't receive twice. */}
            <GrnForm purchase={purchase} requestId={randomUUID()} action={confirmGrn.bind(null, purchase.id)} />
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent>
            <EmptyState icon={PackageSearch} title="Nothing to receive" description={allowed.reason} />
          </CardContent>
        </Card>
      )}
    </>
  );
}

async function ChoosePurchase({ query }: { query: string }) {
  const purchases = await listReceivablePurchases(query);
  return (
    <>
      <PageIntro back={{ href: "/grn", label: "All GRNs" }} description="Choose the ordered purchase the goods arrived for." />
      <PageHeading>Receive goods</PageHeading>
      <Card>
        <CardHeader>
          <CardTitle>
            <h3>Purchases awaiting delivery</h3>
          </CardTitle>
          <div className="pt-2">
            <SearchInput label="Search purchases to receive" placeholder="Purchase reference, supplier or supplier bill" />
          </div>
        </CardHeader>
        <CardContent className="px-0">
          {purchases.length === 0 ? (
            <EmptyState
              icon={PackageSearch}
              title={query ? "No matching purchases" : "No purchases awaiting delivery"}
              description={query ? "Try another reference or supplier." : "Place a purchase order first; it then appears here until everything is received."}
            />
          ) : (
            <ul className="divide-y border-t" data-testid="receivable-purchases">
              {purchases.map((p) => (
                <li key={p.id}>
                  <Link href={`/grn/new?purchase=${p.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium">{p.number}</span>
                      <span className="truncate text-sm">{p.supplierName}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatCalendarDate(p.date)} · {p.outstandingLines} of {p.lines} product{p.lines === 1 ? "" : "s"} outstanding
                        {p.supplierInvoiceRef ? ` · bill ${p.supplierInvoiceRef}` : ""}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <PurchaseStatusBadge status={p.status} />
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
