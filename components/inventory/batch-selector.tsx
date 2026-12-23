"use client";

import { useId } from "react";
import { Layers } from "lucide-react";
import { cn } from "cn";
import { formatCalendarDate, formatQuantity, formatUnitPrice } from "@/lib/format";
import type { SelectableBatch } from "@/lib/inventory/queries";

/**
 * Manual batch selection (FR-STK-03): the owner picks the exact batch. No
 * batch is pre-selected by FIFO or any other rule; the list is only shown
 * oldest-received first. A batch can be disabled with a reason (e.g. nothing
 * left to take out). Shared by stock adjustments and, in Stage 8, delivery lines.
 */
export function BatchSelector({
  batches,
  value,
  onChange,
  unit,
  name = "batchId",
  label = "Batch",
  disabledReason,
  invalid,
  describedBy,
}: {
  batches: SelectableBatch[];
  value: string;
  onChange: (batchId: string) => void;
  unit: string;
  name?: string;
  label?: string;
  disabledReason?: (batch: SelectableBatch) => string | null;
  invalid?: boolean;
  describedBy?: string;
}) {
  const groupId = useId();
  if (batches.length === 0) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
        <Layers className="size-4" aria-hidden />
        No received batches for this product.
      </div>
    );
  }
  return (
    <div role="radiogroup" aria-labelledby={`${groupId}-label`} aria-invalid={invalid || undefined} aria-describedby={describedBy} className="flex flex-col gap-2" data-testid="batch-selector">
      <span id={`${groupId}-label`} className="sr-only">
        {label}
      </span>
      {batches.map((batch) => {
        const reason = disabledReason?.(batch) ?? null;
        const selected = value === batch.id;
        const inputId = `${groupId}-${batch.id}`;
        return (
          <label
            key={batch.id}
            htmlFor={inputId}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
              selected ? "border-foreground bg-muted/60" : "hover:bg-muted/40",
              reason && "cursor-not-allowed opacity-60 hover:bg-transparent",
            )}
            data-testid="batch-option"
          >
            <input
              type="radio"
              id={inputId}
              name={name}
              value={batch.id}
              checked={selected}
              disabled={Boolean(reason)}
              onChange={() => onChange(batch.id)}
              className="mt-1 size-4 accent-foreground"
              aria-label={`Batch ${batch.number}, ${formatQuantity(batch.available)} ${unit} available`}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-mono text-sm font-medium">{batch.number}</span>
                <span className="text-sm font-medium tabular-nums" data-testid="batch-option-available">
                  {formatQuantity(batch.available)} {unit} available
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                Buying price {formatUnitPrice(batch.unitCost)} · received {batch.receivedDay ? formatCalendarDate(batch.receivedDay) : "—"}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {batch.supplierName} · {batch.purchaseNumber}
              </span>
              {reason && <span className="text-xs text-muted-foreground">{reason}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}
