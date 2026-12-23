import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightLeft, type LucideIcon } from "lucide-react";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCalendarDate, formatDateTime, formatQuantity } from "@/lib/format";
import type { MovementRow } from "@/lib/inventory/queries";
import { MOVEMENT_LABEL } from "@/lib/inventory/rules";

/** "24 pcs"; signed shows "+3" / "−3" (a real minus sign). */
export function Qty({ value, unit, signed = false, className }: { value: string; unit?: string; signed?: boolean; className?: string }) {
  const negative = value.trim().startsWith("-");
  const text = formatQuantity(value.replace(/^-/, ""));
  return (
    <span className={cn("tabular-nums whitespace-nowrap", className)}>
      {signed ? (negative ? "−" : "+") : negative ? "−" : ""}
      {text}
      {unit ? ` ${unit}` : ""}
    </span>
  );
}

/** English name, optional Sinhala name, optional code. */
export function ProductLabel({ product, href }: { product: { nameEn: string; nameSi: string | null; sku: string | null }; href?: string }) {
  return (
    <span className="flex min-w-0 flex-col">
      {href ? (
        <Link href={href} className="truncate font-medium hover:underline">
          {product.nameEn}
        </Link>
      ) : (
        <span className="truncate font-medium">{product.nameEn}</span>
      )}
      {product.nameSi && (
        <span className="truncate text-sm text-muted-foreground" lang="si">
          {product.nameSi}
        </span>
      )}
      {product.sku && <span className="truncate font-mono text-xs text-muted-foreground">{product.sku}</span>}
    </span>
  );
}

/** Headline figure tile (inventory overview, product and batch pages). */
export function StatTile({ label, value, detail, icon: Icon, href, testId }: { label: string; value: ReactNode; detail?: ReactNode; icon: LucideIcon; href?: string; testId: string }) {
  const body = (
    <Card className={cn("h-full gap-2 px-5 py-4", href && "transition-colors group-hover:bg-muted/40")}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon className="size-4" aria-hidden />
        </span>
      </div>
      <p className="text-2xl font-semibold tracking-tight" data-testid={`${testId}-value`}>
        {value}
      </p>
      {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
    </Card>
  );
  return href ? (
    <Link href={href} className="group rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50" data-testid={testId}>
      {body}
    </Link>
  ) : (
    <div data-testid={testId}>{body}</div>
  );
}

/**
 * Stock movement ledger rows: before -> change -> after per batch. Used for
 * the movement history page, product and batch pages and the overview.
 */
export function MovementTable({
  rows,
  timezone,
  show = { product: true, batch: true },
  empty = "No stock movements yet. Movements are recorded when goods are received, adjusted or delivered.",
  testId = "movement-row",
}: {
  rows: MovementRow[];
  timezone: string;
  show?: { product?: boolean; batch?: boolean };
  empty?: string;
  testId?: string;
}) {
  if (rows.length === 0) return <EmptyState icon={ArrowRightLeft} title="No movements" description={empty} compact />;
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Date</TableHead>
              <TableHead>Movement</TableHead>
              {show.product && <TableHead>Product</TableHead>}
              {show.batch && <TableHead>Batch</TableHead>}
              <TableHead className="text-right">Before</TableHead>
              <TableHead className="text-right">Change</TableHead>
              <TableHead className="text-right">After</TableHead>
              <TableHead className="pr-4">Reason · by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((m) => (
              <TableRow key={m.id} data-testid={testId}>
                <TableCell className="pl-4 align-top whitespace-nowrap">
                  <span className="block">{formatCalendarDate(m.day)}</span>
                  <span className="block text-xs text-muted-foreground">{formatDateTime(m.at, timezone)}</span>
                </TableCell>
                <TableCell className="align-top">
                  <span className="block font-medium" data-testid="movement-type">
                    {MOVEMENT_LABEL[m.kind]}
                  </span>
                  {m.reference && (
                    <Link href={m.reference.href} className="text-xs text-muted-foreground hover:text-foreground hover:underline">
                      {m.reference.label}
                    </Link>
                  )}
                </TableCell>
                {show.product && (
                  <TableCell className="max-w-56 align-top">
                    <ProductLabel product={m.product} href={`/inventory/products/${m.product.id}`} />
                  </TableCell>
                )}
                {show.batch && (
                  <TableCell className="align-top">
                    <Link href={`/inventory/batches/${m.batch.id}`} className="font-mono text-xs hover:underline">
                      {m.batch.number}
                    </Link>
                  </TableCell>
                )}
                <TableCell className="text-right align-top text-muted-foreground">
                  <Qty value={m.before} />
                </TableCell>
                <TableCell className="text-right align-top font-medium" data-testid="movement-change">
                  <Qty value={m.change} signed unit={m.product.unit} />
                </TableCell>
                <TableCell className="text-right align-top" data-testid="movement-after">
                  <Qty value={m.after} />
                </TableCell>
                <TableCell className="max-w-72 pr-4 align-top text-sm">
                  <span className="line-clamp-2 break-words text-muted-foreground">{m.reason ?? "—"}</span>
                  <span className="block text-xs text-muted-foreground">by {m.by}</span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="divide-y md:hidden">
        {rows.map((m) => (
          <li key={m.id} className="flex items-start justify-between gap-3 px-4 py-3" data-testid={`${testId}-mobile`}>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">{MOVEMENT_LABEL[m.kind]}</span>
              {show.product && <span className="truncate text-sm">{m.product.nameEn}</span>}
              <span className="truncate text-xs text-muted-foreground">
                {[show.batch ? m.batch.number : null, m.reference?.label, formatCalendarDate(m.day)].filter(Boolean).join(" · ")}
              </span>
            </div>
            <div className="flex shrink-0 flex-col items-end text-sm">
              <Qty value={m.change} signed unit={m.product.unit} className="font-medium" />
              <span className="text-xs text-muted-foreground">
                <Qty value={m.before} /> → <Qty value={m.after} />
              </span>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
