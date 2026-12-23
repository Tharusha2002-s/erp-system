"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Loader2 } from "lucide-react";
import { cn } from "cn";
import { Field, controlProps } from "@/components/forms/field";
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
import { ADJUSTMENT_TYPES, ADJUSTMENT_TYPE_LABEL, type OpenItem, allocateOldestFirst } from "@/lib/finance/rules";
import type { FinanceFormState } from "@/lib/finance/shop-actions";
import { add, compare, parseFixed, subtract, toPlainString } from "@/lib/fixed-decimal";
import type { BalanceDirection } from "@/lib/generated/prisma/enums";
import { formatMoney } from "@/lib/format";

export function AdjustmentForm(props: Parameters<typeof AdjustmentFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <AdjustmentFormInner {...props} />
    </FreshOnNavigate>
  );
}

/**
 * Manually increases or reduces a shop's outstanding balance (discount,
 * write-off, correction...). Shows the balance before and after and, for a
 * reduction, which invoices it is applied to (oldest first). Never cash.
 */
function AdjustmentFormInner({
  shop,
  items,
  requestId,
  today,
  currency,
  action,
}: {
  shop: { id: string; name: string; outstanding: string };
  items: OpenItem[];
  requestId: string;
  today: string;
  currency: string;
  action: (state: FinanceFormState, formData: FormData) => Promise<FinanceFormState>;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as FinanceFormState);
  const fid = useFieldIds();
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  const money = (v: string) => formatMoney(v, currency);

  const [direction, setDirection] = useState<BalanceDirection>("REDUCTION");
  const [type, setType] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const before = parseFixed(shop.outstanding, 2)!;
  const value = parseFixed(amount, 2, 12);
  const tooMuch = direction === "REDUCTION" && value !== null && compare(value, before) > 0;
  const after = value && !tooMuch ? toPlainString(direction === "INCREASE" ? add(before, value) : subtract(before, value)) : null;
  const plan = direction === "REDUCTION" && value && value.units > 0n && !tooMuch ? allocateOldestFirst(items, toPlainString(value)) : null;
  const types = ADJUSTMENT_TYPES[direction];

  const review = () => {
    if (!types.includes(type as never)) return setLocalError("Choose the adjustment type.");
    if (!value || value.units === 0n) return setLocalError("Enter the adjustment amount.");
    if (tooMuch) return setLocalError(`The shop owes ${money(shop.outstanding)}. A reduction can't take the balance below zero.`);
    if (reason.trim().length < 3) return setLocalError("Give the reason for this adjustment.");
    setLocalError(null);
    setConfirmOpen(true);
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={localError ?? state.error ?? err("form") ?? err("shopId")} fieldErrorCount={Object.keys(errors).length} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="shopId" value={shop.id} />
      <input type="hidden" name="direction" value={direction} />
      <input type="hidden" name="expectedBalance" value={shop.outstanding} />

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Direction</span>
        <div className="grid grid-cols-2 gap-2 sm:max-w-md" role="radiogroup" aria-label="Direction">
          {(["REDUCTION", "INCREASE"] as const).map((d) => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={direction === d}
              onClick={() => {
                setDirection(d);
                if (!ADJUSTMENT_TYPES[d].includes(type as never)) setType("");
              }}
              className={cn("flex h-10 items-center justify-center gap-2 rounded-lg border text-sm font-medium", direction === d ? "border-foreground bg-muted" : "hover:bg-muted/50")}
            >
              {d === "REDUCTION" ? <ArrowDown className="size-4" aria-hidden /> : <ArrowUp className="size-4" aria-hidden />}
              {d === "REDUCTION" ? "Reduce balance" : "Increase balance"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={fid("type")} label="Adjustment type" required error={err("type")}>
          <NativeSelect {...controlProps(fid("type"), err("type"), false, "type")} value={type} onChange={(event) => setType(event.target.value)}>
            <option value="">Choose a type</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {ADJUSTMENT_TYPE_LABEL[t]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={fid("amount")} label="Adjustment amount" required error={err("amount") ?? (tooMuch ? `More than the shop owes (${money(shop.outstanding)}).` : undefined)}>
          <Input {...controlProps(fid("amount"), err("amount"), false, "amount")} value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" autoComplete="off" className="text-right tabular-nums" />
        </Field>
        <Field id={fid("date")} label="Adjustment date" required error={err("date")}>
          <Input {...controlProps(fid("date"), err("date"), false, "date")} type="date" defaultValue={today} max={today} />
        </Field>
        <div className="hidden sm:block" />
        <Field id={fid("reason")} label="Reason" required error={err("reason")} className="sm:col-span-2" hint="Why the balance changes, e.g. the discount agreed or the error corrected.">
          <Textarea {...controlProps(fid("reason"), err("reason"), true, "reason")} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} />
        </Field>
        <Field id={fid("notes")} label="Notes" error={err("notes")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} maxLength={1000} rows={2} />
        </Field>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border bg-muted/30 p-4 text-sm" data-testid="adjustment-preview">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-muted-foreground">Outstanding balance</span>
          <span className="tabular-nums">{money(shop.outstanding)}</span>
          <span aria-hidden>→</span>
          <span className="text-base font-semibold tabular-nums" data-testid="adjustment-after">
            {after ? money(after) : "—"}
          </span>
        </p>
        {plan && plan.length > 0 && (
          <p className="text-muted-foreground" data-testid="adjustment-plan">
            Applied oldest first to: {plan.map((p) => `${p.number} (${money(p.amount)})`).join(", ")}
          </p>
        )}
        <p className="text-xs text-muted-foreground">Not a payment: no cash is recorded and the invoices themselves are never changed.</p>
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="outline" className="h-9 px-4">
          <Link href={`/payments/shops/${shop.id}`}>Cancel</Link>
        </Button>
        <Button type="button" className="h-9 px-4" onClick={review} disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {pending ? "Saving…" : "Review adjustment"}
        </Button>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {direction === "REDUCTION" ? "Reduce" : "Increase"} {shop.name}&apos;s balance by {value ? money(toPlainString(value)) : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {type ? ADJUSTMENT_TYPE_LABEL[type as keyof typeof ADJUSTMENT_TYPE_LABEL] : ""}: {money(shop.outstanding)} → {after ? money(after) : ""}. Reason: {reason}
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
