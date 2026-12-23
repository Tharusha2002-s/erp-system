import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, SearchX } from "lucide-react";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { TableHead } from "@/components/ui/table";
import { type RawSearchParams, listHref } from "@/lib/list-params";
import type { LucideIcon } from "lucide-react";

/** Column header that toggles sorting via the URL (server-rendered link). */
export function SortableHead({
  label,
  column,
  pathname,
  searchParams,
  sort,
  dir,
  className,
  defaultDir = "asc",
}: {
  label: string;
  column: string;
  pathname: string;
  searchParams: RawSearchParams;
  sort: string;
  dir: "asc" | "desc";
  className?: string;
  defaultDir?: "asc" | "desc";
}) {
  const active = sort === column;
  const nextDir = active ? (dir === "asc" ? "desc" : "asc") : defaultDir;
  const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <TableHead className={className} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <Link
        href={listHref(pathname, searchParams, { sort: column, dir: nextDir })}
        scroll={false}
        className={cn("-ml-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground", active ? "text-foreground" : "text-muted-foreground")}
      >
        {label}
        <Icon className="size-3.5" aria-hidden />
      </Link>
    </TableHead>
  );
}

/** "Showing 21-40 of 57" plus previous/next page links. */
export function Pagination({
  pathname,
  searchParams,
  page,
  pageCount,
  total,
  pageSize,
  noun,
}: {
  pathname: string;
  searchParams: RawSearchParams;
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  noun: string;
}) {
  const current = Math.min(page, pageCount);
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(current * pageSize, total);
  const link = (target: number, label: string, icon: ReactNode, disabled: boolean) =>
    disabled ? (
      <span className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-sm text-muted-foreground opacity-50" aria-disabled>
        {icon}
        {label}
      </span>
    ) : (
      <Link
        href={listHref(pathname, searchParams, { page: target })}
        scroll={false}
        className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-sm hover:bg-muted"
      >
        {icon}
        {label}
      </Link>
    );

  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm">
      <p className="text-muted-foreground" data-testid="list-range">
        {total === 0 ? `No ${noun}` : `Showing ${from}–${to} of ${total} ${noun}`}
      </p>
      {pageCount > 1 && (
        <div className="flex items-center gap-2">
          {link(current - 1, "Previous", <ChevronLeft className="size-4" aria-hidden />, current <= 1)}
          <span className="text-muted-foreground tabular-nums">
            Page {current} of {pageCount}
          </span>
          {link(current + 1, "Next", <ChevronRight className="size-4" aria-hidden />, current >= pageCount)}
        </div>
      )}
    </nav>
  );
}

/** Empty list: either nothing exists yet, or nothing matches the filters. */
export function ListEmpty({
  filtered,
  icon,
  noun,
  createHint,
}: {
  filtered: boolean;
  icon: LucideIcon;
  noun: string;
  createHint: string;
}) {
  return filtered ? (
    <EmptyState icon={SearchX} title={`No ${noun} match your search`} description="Try a different search term or clear the filters." />
  ) : (
    <EmptyState icon={icon} title={`No ${noun} yet`} description={createHint} />
  );
}

/** Card wrapper with the toolbar on top and the table/list below. */
export function ListCard({ toolbar, children }: { toolbar: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card text-card-foreground">
      <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:flex-wrap sm:items-center">{toolbar}</div>
      {children}
    </div>
  );
}
