"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "cn";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { BalanceFormState } from "@/lib/business-balance/actions";
import { formatMoney } from "@/lib/format";

type Action = (state: BalanceFormState, formData: FormData) => Promise<BalanceFormState>;

type Choice<T extends string> = { value: T; title: string; hint: string };

const DIRECTIONS: Choice<"ADD" | "DEDUCT">[] = [
  { value: "ADD", title: "Add", hint: "Raises the business balance." },
  { value: "DEDUCT", title: "Deduct", hint: "Lowers the business balance." },
];

const SOURCES: Choice<"CASH" | "SALES_REVENUE">[] = [
  { value: "CASH", title: "Cash", hint: "Cash moved into (or out of) the business balance. No cashbook entry is made: cash already recorded is never counted twice." },
  { value: "SALES_REVENUE", title: "Sales revenue", hint: "Moves this amount from the sales revenue not yet moved. Invoices, sales figures and cash stay as they are." },
];

function ChoiceGroup<T extends string>({ name, legend, options, value, onChange, error }: { name: string; legend: string; options: Choice<T>[]; value: T; onChange: (value: T) => void; error?: string }) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2" data-testid={`balance-${name}`} aria-invalid={error ? true : undefined}>
      <legend className="mb-1.5 text-sm font-medium">
        {legend} <span className="text-destructive">*</span>
      </legend>
      {options.map((option) => (
        <label key={option.value} className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2", value === option.value ? "border-foreground/40 bg-muted/40" : "")}>
          <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} className="mt-1 size-4 accent-foreground" />
          <span className="flex flex-col">
            <span className="text-sm font-medium">{option.title}</span>
            <span className="text-xs text-muted-foreground">{option.hint}</span>
          </span>
        </label>
      ))}
      {error && <p className="text-sm text-destructive sm:col-span-2">{error}</p>}
    </fieldset>
  );
}

function SubmitButton({ pending, label }: { pending: boolean; label: string }) {
  return (
    <div className="flex justify-end">
      <Button type="submit" className="h-9 px-4" disabled={pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden />}
        {label}
      </Button>
    </div>
  );
}

/** "Add balance entry": Add / Deduct, Cash / Sales revenue, amount, date, description, reference, notes. */
export function BalanceEntryForm(props: { action: Action; requestId: string; today: string; recordedBy: string; currency: string; salesNotMoved: string }) {
  return (
    <FreshOnNavigate>
      <BalanceEntryFormInner {...props} />
    </FreshOnNavigate>
  );
}

function BalanceEntryFormInner({ action, requestId, today, recordedBy, currency, salesNotMoved }: { action: Action; requestId: string; today: string; recordedBy: string; currency: string; salesNotMoved: string }) {
  const { state, pending, onSubmit } = useFormAction(action, {} as BalanceFormState);
  const [direction, setDirection] = useState<"ADD" | "DEDUCT">("ADD");
  const [source, setSource] = useState<"CASH" | "SALES_REVENUE">("CASH");
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate data-testid="balance-entry-form">
      <FormAlert error={state.error ?? err("form")} fieldErrorCount={Object.keys(errors).length} />
      <input type="hidden" name="requestId" value={requestId} />
      <FormSection title="Add balance entry" description={`Only entries like this change the business balance. Recorded by ${recordedBy}.`}>
        <div className="flex flex-col gap-4 sm:col-span-2">
          <ChoiceGroup name="direction" legend="Entry type" options={DIRECTIONS} value={direction} onChange={setDirection} error={err("direction")} />
          <ChoiceGroup name="source" legend="Source" options={SOURCES} value={source} onChange={setSource} error={err("source")} />
          {source === "SALES_REVENUE" && (
            <p className="text-xs text-muted-foreground" data-testid="balance-sales-hint">
              Sales revenue not yet moved: <span className="font-medium text-foreground tabular-nums">{formatMoney(salesNotMoved, currency)}</span>
            </p>
          )}
        </div>
        <Field id={fid("amount")} label="Amount" required error={err("amount")}>
          <Input {...controlProps(fid("amount"), err("amount"), false, "amount")} inputMode="decimal" autoComplete="off" className="text-right tabular-nums" />
        </Field>
        <Field id={fid("date")} label="Transaction date" required error={err("date")}>
          <Input {...controlProps(fid("date"), err("date"), false, "date")} type="date" defaultValue={today} max={today} />
        </Field>
        <Field id={fid("description")} label="Description" required error={err("description")} className="sm:col-span-2">
          <Input {...controlProps(fid("description"), err("description"), false, "description")} maxLength={500} autoComplete="off" />
        </Field>
        <Field id={fid("reference")} label="Reference number" error={err("reference")}>
          <Input {...controlProps(fid("reference"), err("reference"), false, "reference")} maxLength={100} autoComplete="off" />
        </Field>
        <Field id={fid("notes")} label="Notes" error={err("notes")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} maxLength={1000} rows={2} />
        </Field>
      </FormSection>
      <SubmitButton pending={pending} label={direction === "ADD" ? "Add to balance" : "Deduct from balance"} />
    </form>
  );
}

/** "Set opening business balance": once; suggested from the cashbook's opening cash balance. */
export function OpeningBalanceForm(props: { action: Action; requestId: string; today: string; suggested: string; currency: string }) {
  return (
    <FreshOnNavigate>
      <OpeningBalanceFormInner {...props} />
    </FreshOnNavigate>
  );
}

function OpeningBalanceFormInner({ action, requestId, today, suggested, currency }: { action: Action; requestId: string; today: string; suggested: string; currency: string }) {
  const { state, pending, onSubmit } = useFormAction(action, {} as BalanceFormState);
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  const hasSuggestion = Number(suggested) > 0;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate data-testid="balance-opening-form">
      <FormAlert error={state.error ?? err("form")} fieldErrorCount={Object.keys(errors).length} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="kind" value="opening" />
      <FormSection
        title="Opening business balance"
        description={
          hasSuggestion
            ? `Where the business balance starts. Suggested: your opening cash balance in the cashbook (${formatMoney(suggested, currency)}), without any sales added.`
            : "Where the business balance starts."
        }
      >
        <Field id={fid("amount")} label="Opening balance" required error={err("amount")}>
          <Input {...controlProps(fid("amount"), err("amount"), false, "amount")} inputMode="decimal" autoComplete="off" defaultValue={hasSuggestion ? suggested : ""} className="text-right tabular-nums" />
        </Field>
        <Field id={fid("date")} label="As of" required error={err("date")}>
          <Input {...controlProps(fid("date"), err("date"), false, "date")} type="date" defaultValue={today} max={today} />
        </Field>
        <Field id={fid("description")} label="Description" required error={err("description")} className="sm:col-span-2">
          <Input {...controlProps(fid("description"), err("description"), false, "description")} maxLength={500} autoComplete="off" defaultValue="Opening business balance" />
        </Field>
        <Field id={fid("notes")} label="Notes" error={err("notes")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} maxLength={1000} rows={2} />
        </Field>
      </FormSection>
      <SubmitButton pending={pending} label="Set opening balance" />
    </form>
  );
}
