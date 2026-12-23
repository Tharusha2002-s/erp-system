"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { addSuggestedExpenseCategories, saveExpenseCategory } from "@/lib/finance/other-actions";
import { PAYMENT_METHOD_LABEL } from "@/lib/finance/rules";
import type { FinanceFormState } from "@/lib/finance/shop-actions";
import { MANUAL_CASH_LABEL, MANUAL_CASH_TYPES, METHODS } from "@/lib/finance/validation";
import { formatMoney } from "@/lib/format";

type Action = (state: FinanceFormState, formData: FormData) => Promise<FinanceFormState>;

function MethodSelect({ id, error }: { id: string; error?: string }) {
  return (
    <NativeSelect {...controlProps(id, error, false, "method")} defaultValue="CASH">
      {METHODS.map((m) => (
        <option key={m} value={m}>
          {PAYMENT_METHOD_LABEL[m]}
        </option>
      ))}
    </NativeSelect>
  );
}

function Submit({ pending, label, cancelHref }: { pending: boolean; label: string; cancelHref: string }) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button asChild variant="outline" className="h-9 px-4">
        <Link href={cancelHref}>Cancel</Link>
      </Button>
      <Button type="submit" className="h-9 px-4" disabled={pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden />}
        {label}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------- expense ---

export function ExpenseForm(props: { action: Action; categories: { id: string; name: string }[]; requestId: string; today: string }) {
  return (
    <FreshOnNavigate>
      <ExpenseFormInner {...props} />
    </FreshOnNavigate>
  );
}

function ExpenseFormInner({ action, categories, requestId, today }: { action: Action; categories: { id: string; name: string }[]; requestId: string; today: string }) {
  const { state, pending, onSubmit } = useFormAction(action, {} as FinanceFormState);
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={state.error ?? err("form")} fieldErrorCount={Object.keys(errors).length} />
      <input type="hidden" name="requestId" value={requestId} />
      <FormSection title="Expense" description="An operating cost of the business. Recording it adds one money-out cashbook entry.">
        <Field id={fid("categoryId")} label="Category" required error={err("categoryId")}>
          <NativeSelect {...controlProps(fid("categoryId"), err("categoryId"), false, "categoryId")} defaultValue="">
            <option value="">Choose a category</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={fid("amount")} label="Amount" required error={err("amount")}>
          <Input {...controlProps(fid("amount"), err("amount"), false, "amount")} inputMode="decimal" autoComplete="off" className="text-right tabular-nums" />
        </Field>
        <Field id={fid("date")} label="Expense date" required error={err("date")}>
          <Input {...controlProps(fid("date"), err("date"), false, "date")} type="date" defaultValue={today} max={today} />
        </Field>
        <Field id={fid("method")} label="Payment method" required error={err("method")}>
          <MethodSelect id={fid("method")} error={err("method")} />
        </Field>
        <Field id={fid("description")} label="Description" required error={err("description")} className="sm:col-span-2">
          <Input {...controlProps(fid("description"), err("description"), false, "description")} maxLength={500} autoComplete="off" />
        </Field>
        <Field id={fid("payee")} label="Paid to" error={err("payee")}>
          <Input {...controlProps(fid("payee"), err("payee"), false, "payee")} maxLength={200} autoComplete="off" />
        </Field>
        <Field id={fid("reference")} label="Reference" error={err("reference")} hint="Bill, receipt or cheque number.">
          <Input {...controlProps(fid("reference"), err("reference"), true, "reference")} maxLength={100} autoComplete="off" />
        </Field>
        <Field id={fid("notes")} label="Notes" error={err("notes")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} maxLength={1000} rows={2} />
        </Field>
      </FormSection>
      <Submit pending={pending} label="Save expense" cancelHref="/expenses" />
    </form>
  );
}

// --------------------------------------------------------------- cashbook ---

export function CashEntryForm(props: { action: Action; requestId: string; today: string; hasOpening: boolean }) {
  return (
    <FreshOnNavigate>
      <CashEntryFormInner {...props} />
    </FreshOnNavigate>
  );
}

function CashEntryFormInner({ action, requestId, today, hasOpening }: { action: Action; requestId: string; today: string; hasOpening: boolean }) {
  const { state, pending, onSubmit } = useFormAction(action, {} as FinanceFormState);
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={state.error ?? err("form")} fieldErrorCount={Object.keys(errors).length} />
      <input type="hidden" name="requestId" value={requestId} />
      <FormSection
        title="Manual entry"
        description="Only for money that isn't a shop payment, supplier payment or expense (those are recorded from their own pages)."
      >
        <Field id={fid("type")} label="Kind of entry" required error={err("type")} hint={hasOpening ? "An opening balance already exists; add another only to correct it." : undefined}>
          <NativeSelect {...controlProps(fid("type"), err("type"), Boolean(hasOpening), "type")} defaultValue={hasOpening ? "OWNER_CONTRIBUTION" : "OPENING_BALANCE"}>
            {MANUAL_CASH_TYPES.map((t) => (
              <option key={t} value={t}>
                {MANUAL_CASH_LABEL[t]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={fid("amount")} label="Amount" required error={err("amount")}>
          <Input {...controlProps(fid("amount"), err("amount"), false, "amount")} inputMode="decimal" autoComplete="off" className="text-right tabular-nums" />
        </Field>
        <Field id={fid("date")} label="Date" required error={err("date")}>
          <Input {...controlProps(fid("date"), err("date"), false, "date")} type="date" defaultValue={today} max={today} />
        </Field>
        <Field id={fid("method")} label="Method" required error={err("method")}>
          <MethodSelect id={fid("method")} error={err("method")} />
        </Field>
        <Field id={fid("description")} label="Description" required error={err("description")} className="sm:col-span-2">
          <Input {...controlProps(fid("description"), err("description"), false, "description")} maxLength={500} autoComplete="off" />
        </Field>
      </FormSection>
      <Submit pending={pending} label="Save entry" cancelHref="/payments/cashbook" />
    </form>
  );
}

// ------------------------------------------------------ expense categories ---

export function CategoryManager({ categories, currency }: { categories: { id: string; name: string; isActive: boolean; count: number; amount: string }[]; currency: string }) {
  const [name, setName] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const fid = useFieldIds();
  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>, after?: () => void) =>
    startTransition(async () => {
      setError(null);
      const result = await fn();
      if (result.ok) {
        toast.success(result.message);
        after?.();
        router.refresh();
      } else setError(result.error);
    });

  return (
    <div className="flex flex-col gap-4">
      <FormAlert error={error ?? undefined} />
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(() => saveExpenseCategory(null, name, true), () => setName(""));
        }}
      >
        <div className="flex min-w-56 flex-1 flex-col gap-2">
          <label htmlFor={fid("name")} className="text-sm font-medium">
            New category
          </label>
          <Input id={fid("name")} value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoComplete="off" />
        </div>
        <Button type="submit" className="h-9 px-4" disabled={pending}>
          <Plus aria-hidden />
          Add category
        </Button>
        <Button type="button" variant="outline" className="h-9 px-4" disabled={pending} onClick={() => run(() => addSuggestedExpenseCategories())}>
          Add suggested categories
        </Button>
      </form>
      {categories.length === 0 ? (
        <p className="text-sm text-muted-foreground">No categories yet. Add your own, or the suggested ones (transport, fuel, rent, salaries...).</p>
      ) : (
        <ul className="divide-y rounded-xl border" data-testid="expense-categories">
          {categories.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5" data-testid="expense-category">
              <div className="flex flex-col">
                <span className="font-medium">{c.name}</span>
                <span className="text-xs text-muted-foreground">
                  {c.count} expense{c.count === 1 ? "" : "s"} · {formatMoney(c.amount, currency)}
                </span>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={c.isActive} disabled={pending} onCheckedChange={(on) => run(() => saveExpenseCategory(c.id, c.name, on))} aria-label={`${c.name} active`} />
                {c.isActive ? "Active" : "Inactive"}
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
