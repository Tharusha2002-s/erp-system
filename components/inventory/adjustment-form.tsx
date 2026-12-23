"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, Loader2, Minus, Plus } from "lucide-react";
import { cn } from "cn";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { compare, lineTotal, parseFixed, toPlainString } from "@/lib/fixed-decimal";
import { formatMoney, formatQuantity } from "@/lib/format";
import type { AdjustmentFormState } from "@/lib/inventory/actions";
import type { SelectableBatch } from "@/lib/inventory/queries";
import { ADJUSTMENT_REASONS, ADJUSTMENT_REASON_LABEL, type AdjustmentDirection } from "@/lib/inventory/rules";
import { BatchSelector } from "./batch-selector";

type Product = { id: string; nameEn: string; nameSi: string | null; sku: string | null; unit: string; allowsDecimal: boolean };

export function AdjustmentForm(props: Parameters<typeof AdjustmentFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <AdjustmentFormInner {...props} />
    </FreshOnNavigate>
  );
}

function AdjustmentFormInner({
  product,
  batches,
  initialBatchId,
  today,
  requestId,
  currency,
  action,
}: {
  product: Product;
  batches: SelectableBatch[];
  initialBatchId: string | null;
  today: string;
  requestId: string;
  currency: string;
  action: (state: AdjustmentFormState, formData: FormData) => Promise<AdjustmentFormState>;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as AdjustmentFormState);
  const fid = useFieldIds();
  const formRef = useRef<HTMLFormElement>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];

  const [batchId, setBatchId] = useState(initialBatchId && batches.some((b) => b.id === initialBatchId) ? initialBatchId : "");
  const [direction, setDirection] = useState<AdjustmentDirection>("decrease");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const batch = batches.find((b) => b.id === batchId) ?? null;
  const reasons = ADJUSTMENT_REASONS[direction];
  const unit = product.unit;

  // Live preview with the same exact arithmetic as the server.
  const qty = parseFixed(quantity, 3, 11);
  const wholeOk = !qty || product.allowsDecimal || qty.units % 1000n === 0n;
  const available = batch ? parseFixed(batch.available, 3, 12) : null;
  const tooMuch = Boolean(qty && available && direction === "decrease" && compare(qty, available) > 0);
  const after = qty && available && !tooMuch ? toPlainString({ units: direction === "decrease" ? available.units - qty.units : available.units + qty.units, scale: 3 }) : null;
  const value = qty && batch ? toPlainString(lineTotal(qty, parseFixed(batch.unitCost, 4, 12)!)) : null;
  const quantityProblem = quantity && !qty ? "Enter a number with up to 3 decimals." : !wholeOk ? "This product's unit only allows whole numbers." : tooMuch ? `Only ${formatQuantity(batch!.available)} ${unit} available in this batch.` : null;

  const review = () => {
    if (!batch) return setLocalError("Choose the batch to adjust.");
    if (!qty || qty.units <= 0n || quantityProblem) return setLocalError(quantityProblem ?? "Enter the quantity to adjust.");
    if (!reasons.includes(reason as never)) return setLocalError("Choose a reason.");
    if (note.trim().length < 3) return setLocalError("Explain the adjustment (at least 3 characters).");
    setLocalError(null);
    setConfirmOpen(true);
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={localError ?? state.error ?? err("form")} fieldErrorCount={Object.keys(errors).filter((k) => k !== "form").length} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="direction" value={direction} />

      <section className="grid gap-x-8 gap-y-4 border-b pb-6 lg:grid-cols-[14rem_1fr]" aria-labelledby={fid("batch-title")}>
        <div className="flex flex-col gap-1">
          <h2 id={fid("batch-title")} className="text-sm font-semibold">
            Batch
          </h2>
          <p className="text-sm text-muted-foreground">Choose the exact batch whose stock changes. Its GRN and purchase history stay as they are.</p>
        </div>
        <div className="flex flex-col gap-2">
          <BatchSelector
            batches={batches}
            value={batchId}
            onChange={(id) => {
              setBatchId(id);
              setLocalError(null);
            }}
            unit={unit}
            invalid={Boolean(err("batchId"))}
            describedBy={err("batchId") ? `${fid("batch")}-error` : undefined}
            disabledReason={(b) => (direction === "decrease" && Number(b.available) <= 0 ? "Nothing left to take out of this batch." : null)}
          />
          {err("batchId") && (
            <p id={`${fid("batch")}-error`} className="text-sm text-destructive">
              {err("batchId")}
            </p>
          )}
        </div>
      </section>

      <FormSection title="Adjustment" description="Decreases can't take more than the batch holds. Stock never goes below zero.">
        <fieldset className="flex flex-col gap-2 sm:col-span-2">
          <legend className="mb-2 text-sm font-medium">Direction</legend>
          <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
            {(
              [
                ["decrease", "Decrease", Minus],
                ["increase", "Increase", Plus],
              ] as const
            ).map(([key, label, Icon]) => (
              <label
                key={key}
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                  direction === key ? "border-foreground bg-muted/60" : "hover:bg-muted/40",
                )}
              >
                <input
                  type="radio"
                  name={fid("direction")}
                  value={key}
                  checked={direction === key}
                  onChange={() => {
                    setDirection(key);
                    setReason("");
                    if (key === "decrease" && batch && Number(batch.available) <= 0) setBatchId("");
                  }}
                  className="sr-only"
                />
                <Icon className="size-4" aria-hidden />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <Field id={fid("quantity")} label={`Quantity (${unit})`} required error={err("quantity") ?? quantityProblem ?? undefined} hint={product.allowsDecimal ? "Up to 3 decimals." : "Whole numbers only."}>
          <Input
            {...controlProps(fid("quantity"), err("quantity") ?? quantityProblem ?? undefined, true, "quantity")}
            inputMode={product.allowsDecimal ? "decimal" : "numeric"}
            value={quantity}
            onChange={(event) => setQuantity(event.target.value.trim())}
            autoComplete="off"
            maxLength={15}
          />
        </Field>
        <Field id={fid("reason")} label="Reason" required error={err("reason")}>
          <NativeSelect {...controlProps(fid("reason"), err("reason"), false, "reason")} value={reason} onChange={(event) => setReason(event.target.value)} className="w-full">
            <option value="">Choose a reason</option>
            {reasons.map((r) => (
              <option key={r} value={r}>
                {ADJUSTMENT_REASON_LABEL[r]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={fid("date")} label="Adjustment date" required error={err("date")}>
          <Input {...controlProps(fid("date"), err("date"), false, "date")} type="date" defaultValue={today} max={today} />
        </Field>
        <Field id={fid("note")} label="Explanation" required error={err("note")} className="sm:col-span-2" hint="Recorded in the audit trail and the movement history.">
          <Textarea {...controlProps(fid("note"), err("note"), true, "note")} value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} />
        </Field>
      </FormSection>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="rounded-lg border bg-muted/30 px-4 py-3 text-sm" data-testid="adjustment-preview" aria-live="polite">
          {batch && after ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono">{batch.number}</span>
              <span className="tabular-nums">
                {formatQuantity(batch.available)} {unit}
              </span>
              <ArrowRight className="size-4 text-muted-foreground" aria-label="becomes" />
              <span className="font-semibold tabular-nums" data-testid="adjustment-after">
                {formatQuantity(after)} {unit}
              </span>
              {value && (
                <span className="text-muted-foreground">
                  ({direction === "decrease" ? "−" : "+"}
                  {formatMoney(value, currency)} at cost)
                </span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">Choose a batch and quantity to see the result.</span>
          )}
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" className="h-9 px-4">
            <Link href={`/inventory/products/${product.id}`}>Cancel</Link>
          </Button>
          <Button type="button" className="h-9 px-4" onClick={review} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Review adjustment
          </Button>
        </div>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save this stock adjustment?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2 text-sm">
                <p>
                  {direction === "decrease" ? "Remove" : "Add"}{" "}
                  <strong>
                    {qty ? formatQuantity(toPlainString(qty)) : ""} {unit}
                  </strong>{" "}
                  {direction === "decrease" ? "from" : "to"} batch <strong className="font-mono">{batch?.number}</strong> of {product.nameEn}.
                </p>
                {batch && after && (
                  <p>
                    Remaining: {formatQuantity(batch.available)} → <strong>{formatQuantity(after)}</strong> {unit}
                    {value ? ` (${direction === "decrease" ? "−" : "+"}${formatMoney(value, currency)} at cost)` : ""}.
                  </p>
                )}
                <p>Reason: {reason ? ADJUSTMENT_REASON_LABEL[reason as keyof typeof ADJUSTMENT_REASON_LABEL] : ""}. The adjustment can be reversed later, but not edited or deleted.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <Button
              type="button"
              onClick={() => {
                setConfirmOpen(false);
                formRef.current?.requestSubmit();
              }}
            >
              Save adjustment
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
