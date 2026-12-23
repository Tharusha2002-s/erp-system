import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, ClipboardCheck, Plus } from "lucide-react";
import { ClearFilters, DateFilter, FilterSelect, SearchInput } from "@/components/list/list-controls";
import { ListCard, ListEmpty, Pagination } from "@/components/list/list-parts";
import { ListSkeleton, PageIntro } from "@/components/page-parts";
import { GrnStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getBusinessContext } from "@/lib/business-context";
import { formatDateTime, formatQuantity } from "@/lib/format";
import { listGrns, parseGrnListParams } from "@/lib/grn/queries";
import { PAGE_SIZE } from "@/lib/list-params";
import { getSupplierFilterOptions } from "@/lib/purchases/queries";
import { calendarDateIn } from "@/lib/time";

export const metadata: Metadata = { title: "GRN" };

export default function GrnPage({ searchParams }: PageProps<"/grn">) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
      <PageIntro
        description="Goods Received Notes: what physically arrived from suppliers. Only accepted quantities are added to stock."
        actions={
          <Button asChild className="h-9 px-4">
            <Link href="/grn/new">
              <Plus aria-hidden />
              Receive goods
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <GrnList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function GrnList({ searchParams }: { searchParams: PageProps<"/grn">["searchParams"] }) {
  const raw = await searchParams;
  const params = parseGrnListParams(raw);
  const [{ rows, total, pageCount }, suppliers, { timezone }] = await Promise.all([listGrns(params), getSupplierFilterOptions(), getBusinessContext()]);
  const filtered = Boolean(params.q || params.supplier || params.status || params.from || params.to);
  const today = calendarDateIn(timezone);

  return (
    <ListCard
      toolbar={
        <>
          <SearchInput label="Search GRNs" placeholder="GRN number, purchase reference or delivery note" />
          <FilterSelect
            param="supplier"
            label="Filter by supplier"
            options={[{ value: "", label: "All suppliers" }, ...suppliers.map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }))]}
          />
          <FilterSelect
            param="status"
            label="Filter by status"
            options={[
              { value: "", label: "All statuses" },
              { value: "CONFIRMED", label: "Confirmed" },
              { value: "VOIDED", label: "Voided" },
            ]}
          />
          <div className="flex items-center gap-2">
            <DateFilter param="from" label="Received from" max={today} />
            <span className="text-sm text-muted-foreground" aria-hidden>
              –
            </span>
            <DateFilter param="to" label="Received to" max={today} />
          </div>
          <ClearFilters params={["q", "supplier", "status", "from", "to"]} />
        </>
      }
    >
      {rows.length === 0 ? (
        <ListEmpty filtered={filtered} icon={ClipboardCheck} noun="GRNs" createHint="Receive goods against an ordered purchase with “Receive goods”." />
      ) : (
        <>
          <div className="hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">GRN</TableHead>
                  <TableHead>Purchase</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Received</TableHead>
                  <TableHead className="text-right">Products</TableHead>
                  <TableHead className="text-right">Received qty</TableHead>
                  <TableHead className="text-right">Accepted qty</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} data-testid="grn-row">
                    <TableCell className="pl-4">
                      <Link href={`/grn/${row.id}`} className="font-medium hover:underline">
                        {row.number}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Link href={`/purchases/${row.purchaseId}`} className="hover:underline">
                        {row.purchaseNumber}
                      </Link>
                    </TableCell>
                    <TableCell>{row.supplierName}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDateTime(row.receivedAt, timezone)}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.products}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQuantity(row.received)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatQuantity(row.accepted)}</TableCell>
                    <TableCell>
                      <GrnStatusBadge status={row.status} />
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap text-muted-foreground">{formatDateTime(row.createdAt, timezone)}</TableCell>
                    <TableCell>
                      <Link href={`/grn/${row.id}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={`Open ${row.number}`}>
                        <ChevronRight className="size-4" aria-hidden />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="divide-y lg:hidden">
            {rows.map((row) => (
              <li key={row.id}>
                <Link href={`/grn/${row.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted/50">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium">{row.number}</span>
                    <span className="truncate text-sm">
                      {row.supplierName} · {row.purchaseNumber}
                    </span>
                    <span className="text-xs text-muted-foreground">{formatDateTime(row.receivedAt, timezone)}</span>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 text-sm">
                    <span className="tabular-nums">{formatQuantity(row.accepted)} accepted</span>
                    <GrnStatusBadge status={row.status} />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pathname="/grn" searchParams={raw} page={params.page} pageCount={pageCount} total={total} pageSize={PAGE_SIZE} noun="GRNs" />
    </ListCard>
  );
}
