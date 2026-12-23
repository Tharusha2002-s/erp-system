import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { cn } from "cn";
import { Skeleton } from "@/components/ui/skeleton";

/** Description line + primary actions under the header title. */
export function PageIntro({ description, actions, back }: { description?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1.5">
        {back && (
          <Link href={back.href} className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden />
            {back.label}
          </Link>
        )}
        {typeof description === "string" ? <p className="text-sm text-muted-foreground">{description}</p> : description}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** Secondary title inside a page (the page <h1> lives in the header). */
export function PageHeading({ children, badge }: { children: ReactNode; badge?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="text-xl font-semibold tracking-tight">{children}</h2>
      {badge}
    </div>
  );
}

/** Tabs between sibling pages of one module (e.g. Products / Categories). */
export function SubNav({ items, active }: { items: { href: string; label: string; key: string }[]; active: string }) {
  return (
    <nav aria-label="Section" className="flex gap-1 border-b">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.key === active ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
            item.key === active ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

export function ProductsSubNav({ active }: { active: "products" | "categories" }) {
  return (
    <SubNav
      active={active}
      items={[
        { key: "products", href: "/products", label: "Products" },
        { key: "categories", href: "/products/categories", label: "Categories" },
      ]}
    />
  );
}

export function ListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card" aria-busy="true" aria-label="Loading list">
      <div className="flex flex-wrap gap-2 border-b p-3">
        <Skeleton className="h-9 w-full sm:w-72" />
        <Skeleton className="h-9 w-40" />
      </div>
      <div className="flex flex-col divide-y">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center gap-3 px-4 py-3">
            <Skeleton className="size-10 rounded-lg" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-48 max-w-full" />
              <Skeleton className="h-3 w-32" />
            </div>
            <Skeleton className="h-5 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-7 w-64" />
      <div className="grid gap-6 lg:grid-cols-3">
        <Skeleton className="h-72 lg:col-span-2" />
        <Skeleton className="h-72" />
      </div>
    </div>
  );
}

/** Label/value grid for detail pages. Empty values show an em dash. */
export function DetailList({ items }: { items: { label: string; value: ReactNode; wide?: boolean }[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className={cn("flex flex-col gap-0.5", item.wide && "sm:col-span-2")}>
          <dt className="text-xs font-medium text-muted-foreground">{item.label}</dt>
          <dd className="text-sm break-words whitespace-pre-line">{item.value === null || item.value === undefined || item.value === "" ? "—" : item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Detail page header: back link, then the record title (with status and
 * subtitle) on the left and its actions on the right (stacked on phones).
 */
export function DetailHeader({
  back,
  title,
  badge,
  subtitle,
  actions,
}: {
  back: { href: string; label: string };
  title: ReactNode;
  badge?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <Link href={back.href} className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden />
        {back.label}
      </Link>
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <PageHeading badge={badge}>{title}</PageHeading>
          {subtitle}
        </div>
        {actions}
      </div>
    </div>
  );
}
