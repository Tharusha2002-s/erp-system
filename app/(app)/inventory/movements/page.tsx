import { Suspense } from "react";
import { EmptyState } from "@/components/empty-state";
import type { Metadata } from "next";
import Link from "next/link";
import { SearchX, X } from "lucide-react";
import { MovementTable } from "@/components/inventory/parts";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { getBusinessContext } from "@/lib/business-context";
import { getFilterNames, listMovements, parseMovementListParams } from "@/lib/inventory/queries";
import { MOVEMENT_LABEL } from "@/lib/inventory/rules";
import { PAGE_SIZE, listHref } from "@/lib/list-params";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "Stock movements" };

export default function MovementsPage({ searchParams }: PageProps<"/inventory/movements">) {
  return (
    <>
      <PageIntro description="The stock ledger: every increase and decrease, per batch, with the quantity before and after. Entries can't be edited or deleted." />
      <Suspense fallback={<ListSkeleton />}>
        <MovementList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function MovementList({ searchParams }: { searchParams: PageProps<"/inventory/movements">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseMovementListParams(raw);
  const [{ rows, total, pageCount, page }, { timezone }, names] = await Promise.all([
    listMovements(params),
    getBusinessContext(),
    getFilterNames({ product: params.product, batch: params.batch }),
  ]);
  const filtered = Boolean(params.q || params.type || params.product || params.batch || params.from || params.to);
  const today = calendarDateIn(timezone);
  const chip = (key: "product" | "batch", label: string | null) =>
    params[key] && label ? (
      <Link
        href={listHref("/inventory/movements", raw, { [key]: null })}
        className="inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-sm hover:bg-muted"
        aria-label={`Remove ${key} filter ${label}`}
      >
        {key === "product" ? "Product" : "Batch"}: {label}
        <X className="size-3.5" aria-hidden />
      </Link>
    ) : null;

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search movements" placeholder="Product, code, batch, GRN or adjustment number" />
          <FilterSelect
            param="type"
            label="Filter by movement type"
            options={[
              { value: "", label: "All movement types" },
              ...(["GRN_RECEIPT", "GRN_REVERSAL", "ADJUSTMENT_IN", "ADJUSTMENT_OUT", "DELIVERY_OUT", "DELIVERY_REVERSAL"] as const).map((value) => ({ value, label: MOVEMENT_LABEL[value] })),
            ]}
          />
          <div className="flex items-center gap-2">
            <DateFilter param="from" label="Movements from" max={today} />
            <span className="text-sm text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="Movements to" max={today} />
          </div>
          {chip("product", names.product)}
          {chip("batch", names.batch)}
          <ClearFilters params={["q", "type", "from", "to", "product", "batch"]} />
        </>
      }
    >
      {rows.length === 0 && filtered ? (
        <EmptyState icon={SearchX} title="No movements match your search" description="Try a different search term or clear the filters." />
      ) : (
        <MovementTable rows={rows} timezone={timezone} />
      )}
      <Pagination pathname="/inventory/movements" searchParams={raw} page={page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="movements" />
    </ListCard>
  );
}
