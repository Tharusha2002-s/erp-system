"use client";

import Link from "next/link";
import { Info, Loader2 } from "lucide-react";
import { Field, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { PurchaseFormState } from "@/lib/purchases/actions";

/** Notes and supplier reference only: for purchases whose lines are locked. */
export function PurchaseDetailsForm(props: Parameters<typeof Inner>[0]) {
  return (
    <FreshOnNavigate>
      <Inner {...props} />
    </FreshOnNavigate>
  );
}

function Inner({
  action,
  initial,
  reason,
  cancelHref,
}: {
  action: (state: PurchaseFormState, formData: FormData) => Promise<PurchaseFormState>;
  initial: { supplierInvoiceRef: string; notes: string };
  reason: string | null;
  cancelHref: string;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as PurchaseFormState);
  const fid = useFieldIds();
  const err = (key: string) => state.fieldErrors?.[key]?.[0];
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      {reason && (
        <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {reason} You can still update the supplier reference and notes.
        </p>
      )}
      <FormAlert error={state.error} fieldErrorCount={Object.keys(state.fieldErrors ?? {}).length} />
      <Field id={fid("supplierInvoiceRef")} label="Supplier invoice / reference" error={err("supplierInvoiceRef")}>
        <Input {...controlProps(fid("supplierInvoiceRef"), err("supplierInvoiceRef"), false, "supplierInvoiceRef")} defaultValue={initial.supplierInvoiceRef} maxLength={100} />
      </Field>
      <Field id={fid("notes")} label="Notes" error={err("notes")}>
        <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} defaultValue={initial.notes} maxLength={2000} rows={3} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button asChild variant="outline" className="h-9 px-4">
          <Link href={cancelHref}>Cancel</Link>
        </Button>
        <Button type="submit" className="h-9 px-4" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Save changes
        </Button>
      </div>
    </form>
  );
}
