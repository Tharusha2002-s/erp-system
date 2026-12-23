"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Info, Loader2 } from "lucide-react";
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
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import type { FinanceFormState } from "@/lib/finance/shop-actions";
import { METHODS } from "@/lib/finance/validation";
import { type Fixed, add, compare, parseFixed, subtract, toPlainString, zero } from "@/lib/fixed-decimal";
import { formatCalendarDate, formatMoney } from "@/lib/format";

export type PaymentItem = { key: string; number: string; label: string; day: string; amount: string; outstanding: string; href: string };

const fmt = (v: Fixed) => toPlainString(v);

export function PaymentForm(props: Parameters<typeof PaymentFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <PaymentFormInner {...props} />
    </FreshOnNavigate>
  );
}

/**
 * Records a payment from a shop or to a supplier, split across the chosen
 * invoices or purchases (oldest first is offered, never forced). Live totals
 * use exact decimals; the server re-checks every amount against what is
 * still outstanding.
 */
function PaymentFormInner({
  mode,
  party,
  items,
  requestId,
  today,
  currency,
  action,
  cancelHref,
}: {
  mode: "shop" | "supplier";
  party: { id: string; name: string; outstanding: string };
  items: PaymentItem[];
  requestId: string;
  today: string;
  currency: string;
  action: (state: FinanceFormState, formData: FormData) => Promise<FinanceFormState>;
  cancelHref: string;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as FinanceFormState);
  const fid = useFieldIds();
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  const money = (v: Fixed | string) => formatMoney(typeof v === "string" ? v : fmt(v), currency);

  const [amount, setAmount] = useState("");
  const [applied, setApplied] = useState<Record<string, string>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const noun = mode === "shop" ? "invoice" : "purchase";
  const total = items.reduce((t, i) => add(t, parseFixed(i.outstanding, 2)!), zero(2));
  const parts = items.map((item) => {
    const raw = applied[item.key];
    const value = raw === undefined || raw === "" ? null : parseFixed(raw, 2, 12);
    const open = parseFixed(item.outstanding, 2)!;
    const problem = raw !== undefined && raw !== "" && (!value || value.units === 0n) ? "Enter an amount (up to 2 decimals)." : value && compare(value, open) > 0 ? `Only ${money(item.outstanding)} outstanding.` : null;
    return { item, raw, value, open, problem };
  });
  const appliedTotal = parts.reduce((t, p) => (p.value && !p.problem ? add(t, p.value) : t), zero(2));
  const paymentAmount = parseFixed(amount, 2, 12);
  const balanceAfter = subtract(parseFixed(party.outstanding, 2)!, appliedTotal);

  const toggle = (key: string, on: boolean, outstanding: string) => setApplied((a) => (on ? { ...a, [key]: outstanding } : Object.fromEntries(Object.entries(a).filter(([k]) => k !== key))));
  const payAll = () => {
    setApplied(Object.fromEntries(items.map((i) => [i.key, i.outstanding])));
    setAmount(fmt(total));
  };
  const applyOldestFirst = () => {
    if (!paymentAmount || paymentAmount.units === 0n) return setLocalError("Enter the payment amount first.");
    if (compare(paymentAmount, total) > 0) return setLocalError(`The payment is more than everything outstanding (${money(total)}).`);
    let left = paymentAmount;
    const next: Record<string, string> = {};
    for (const item of items) {
      if (left.units === 0n) break;
      const open = parseFixed(item.outstanding, 2)!;
      const take = compare(open, left) <= 0 ? open : left;
      next[item.key] = fmt(take);
      left = subtract(left, take);
    }
    setLocalError(null);
    setApplied(next);
  };

  // The server reports errors by position in the submitted list ("allocations.2").
  const submitted = parts.filter((p) => p.raw !== undefined && p.raw !== "");
  const submittedIndex = (key: string) => submitted.findIndex((p) => p.item.key === key);
  const allocations = JSON.stringify(submitted.map((p) => ({ key: p.item.key, amount: p.raw })));

  const review = () => {
    if (parts.some((p) => p.problem)) return setLocalError(`Check the amounts entered for each ${noun}.`);
    if (appliedTotal.units === 0n) return setLocalError(`Tick at least one ${noun} to pay.`);
    if (!paymentAmount || paymentAmount.units === 0n) return setLocalError("Enter the payment amount.");
    if (compare(appliedTotal, paymentAmount) !== 0) {
      return setLocalError(`The amounts applied (${money(appliedTotal)}) must add up to the payment amount (${money(paymentAmount)}).`);
    }
    setLocalError(null);
    setConfirmOpen(true);
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={localError ?? state.error ?? err("form") ?? err("allocations") ?? err(mode === "shop" ? "shopId" : "supplierId")} fieldErrorCount={Object.keys(errors).length} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name={mode === "shop" ? "shopId" : "supplierId"} value={party.id} />
      <input type="hidden" name="allocations" value={allocations} />

      <section className="flex flex-col gap-3" aria-labelledby={fid("items-title")}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id={fid("items-title")} className="text-sm font-semibold">
              {mode === "shop" ? "Outstanding invoices" : "Purchases to pay"}
            </h2>
            <p className="text-sm text-muted-foreground">
              Tick what this payment covers. {items.length} open {noun}
              {items.length === 1 ? "" : "s"}, {money(total)} outstanding in total.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={applyOldestFirst}>
              Apply amount oldest first
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={payAll}>
              Pay everything ({money(total)})
            </Button>
          </div>
        </div>
        <ul className="divide-y rounded-xl border" data-testid="pay-items">
          {parts.map(({ item, raw, problem }) => {
            const on = raw !== undefined;
            const serverError = submittedIndex(item.key) >= 0 ? err(`allocations.${submittedIndex(item.key)}`) : undefined;
            const id = fid(`item-${item.key}`);
            return (
              <li key={item.key} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between" data-testid="pay-item">
                <label className="flex min-w-0 cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 accent-foreground"
                    checked={on}
                    onChange={(event) => toggle(item.key, event.target.checked, item.outstanding)}
                    aria-label={`Pay ${item.number}`}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-medium">
                      <Link href={item.href} className="hover:underline" target="_blank">
                        {item.number}
                      </Link>{" "}
                      <span className="font-normal text-muted-foreground">· {item.label}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatCalendarDate(item.day)} · total {money(item.amount)} ·{" "}
                      <span className="font-medium text-foreground" data-testid="pay-item-outstanding">
                        {money(item.outstanding)} outstanding
                      </span>
                    </span>
                    {(problem || serverError) && <span className="text-xs text-destructive">{problem ?? serverError}</span>}
                  </span>
                </label>
                {on && (
                  <div className="flex items-center gap-2 sm:w-44">
                    <label htmlFor={id} className="sr-only">
                      Amount for {item.number}
                    </label>
                    <Input
                      id={id}
                      value={raw}
                      onChange={(event) => setApplied((a) => ({ ...a, [item.key]: event.target.value }))}
                      inputMode="decimal"
                      autoComplete="off"
                      aria-invalid={problem ? true : undefined}
                      className="h-9 text-right tabular-nums"
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <Field id={fid("amount")} label="Payment amount" required error={err("amount")} hint={`Applied to ${noun}s: ${money(appliedTotal)}`}>
          <Input {...controlProps(fid("amount"), err("amount"), true, "amount")} value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" autoComplete="off" className="text-right tabular-nums" />
        </Field>
        <Field id={fid("date")} label="Payment date" required error={err("date")}>
          <Input {...controlProps(fid("date"), err("date"), false, "date")} type="date" defaultValue={today} max={today} />
        </Field>
        <Field id={fid("method")} label="Payment method" required error={err("method")}>
          <NativeSelect {...controlProps(fid("method"), err("method"), false, "method")} defaultValue="CASH">
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABEL[m]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={fid("reference")} label="Reference" error={err("reference")} hint="Cheque, transfer or slip number.">
          <Input {...controlProps(fid("reference"), err("reference"), true, "reference")} maxLength={100} autoComplete="off" />
        </Field>
        <Field id={fid("notes")} label="Notes" error={err("notes")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} maxLength={500} rows={2} />
        </Field>
      </section>

      <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
        <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1">
          <dt className="text-muted-foreground">{mode === "shop" ? "Shop owes now" : "We owe now"}</dt>
          <dd className="text-right tabular-nums">{money(party.outstanding)}</dd>
          <dt className="text-muted-foreground">This payment</dt>
          <dd className="text-right tabular-nums" data-testid="pay-applied">
            {money(appliedTotal)}
          </dd>
          <dt className="font-medium">Balance after</dt>
          <dd className="text-right font-semibold tabular-nums" data-testid="pay-balance-after">
            {money(balanceAfter)}
          </dd>
        </dl>
        {paymentAmount && compare(paymentAmount, appliedTotal) !== 0 && appliedTotal.units > 0n && (
          <p className="flex max-w-sm items-start gap-1.5 text-xs text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            The payment amount and the amounts applied differ. Use “Apply amount oldest first” or adjust the amounts.
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="outline" className="h-9 px-4">
          <Link href={cancelHref}>Cancel</Link>
        </Button>
        <Button type="button" className="h-9 px-4" onClick={review} disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {pending ? "Saving…" : "Review payment"}
        </Button>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {mode === "shop" ? "Record" : "Pay"} {paymentAmount ? money(paymentAmount) : ""} {mode === "shop" ? `from ${party.name}` : `to ${party.name}`}?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2">
                <ul className="divide-y rounded-lg border text-foreground" data-testid="pay-review">
                  {parts
                    .filter((p) => p.value)
                    .map((p) => (
                      <li key={p.item.key} className="flex justify-between gap-3 px-3 py-1.5 text-sm">
                        <span>{p.item.number}</span>
                        <span className="tabular-nums">{money(p.value!)}</span>
                      </li>
                    ))}
                </ul>
                <span>
                  {mode === "shop" ? "The shop's" : "The supplier"} balance becomes {money(balanceAfter)}. One {mode === "shop" ? "money-in" : "money-out"} cashbook entry is recorded.
                </span>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <Button
              type="button"
              onClick={() => {
                setConfirmOpen(false);
                const form = formRef.current;
                if (!form) return;
                (form.elements.namedItem("amount") as HTMLInputElement).value = amount;
                form.requestSubmit();
              }}
            >
              Confirm payment
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
