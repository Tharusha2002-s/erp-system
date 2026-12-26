"use client";

import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { ImageField } from "@/components/products/image-field";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { ProfileFormState } from "@/lib/settings/actions";
import type { getBusinessProfile } from "@/lib/settings/queries";

type Profile = Awaited<ReturnType<typeof getBusinessProfile>>;

export function BusinessProfileForm(props: { profile: Profile; action: (state: ProfileFormState, formData: FormData) => Promise<ProfileFormState> }) {
  return (
    <FreshOnNavigate>
      <Inner {...props} />
    </FreshOnNavigate>
  );
}

function Inner({ profile, action }: { profile: Profile; action: (state: ProfileFormState, formData: FormData) => Promise<ProfileFormState> }) {
  const { state, pending, onSubmit } = useFormAction(action, {} as ProfileFormState);
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  useEffect(() => {
    if (state.ok && state.message) toast.success(state.message);
  }, [state]);
  const text = (name: keyof Profile, label: string, opts: { required?: boolean; hint?: string; max?: number; wide?: boolean } = {}) => (
    <Field id={fid(name)} label={label} required={opts.required} error={err(name)} hint={opts.hint} className={opts.wide ? "sm:col-span-2" : undefined}>
      <Input {...controlProps(fid(name), err(name), Boolean(opts.hint), name)} defaultValue={String(profile[name] ?? "")} maxLength={opts.max ?? 200} autoComplete="off" />
    </Field>
  );
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={state.error} fieldErrorCount={Object.keys(errors).length} />
      <FormSection title="Business" description="Printed at the top of every invoice and receipt.">
        {text("businessName", "Business name", { required: true, max: 120, wide: true })}
        <Field id={fid("addressLine")} label="Address" error={err("addressLine")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("addressLine"), err("addressLine"), false, "addressLine")} defaultValue={profile.addressLine} maxLength={300} rows={2} />
        </Field>
        {text("phone", "Phone", { max: 50 })}
        {text("email", "Email")}
        {text("registrationNo", "Business registration no.", { max: 60 })}
      </FormSection>
      <FormSection title="Logo" description="Printed at the top of A4 reports, invoices and GRNs. Without a logo, the app's own mark is used.">
        <ImageField id={fid("image")} currentUrl={profile.logoUrl} error={err("image")} label="Business logo" logo />
      </FormSection>
      <FormSection title="Receipts" description="The shop receipt (thermal printer) and invoice footer.">
        {text("signatoryName", "Signed by (name)", { max: 100, hint: "Printed under the signature line, e.g. the warehouse manager." })}
        {text("signatoryTitle", "Signed by (title)", { max: 100, hint: "e.g. Warehouse Manager" })}
        <Field
          id={fid("invoiceFooterNote")}
          label="Footer note"
          error={err("invoiceFooterNote")}
          hint="Printed at the bottom of every receipt and invoice, e.g. Thank you! Press Enter for a new line, e.g. a phone number."
          className="sm:col-span-2"
        >
          <Textarea {...controlProps(fid("invoiceFooterNote"), err("invoiceFooterNote"), true, "invoiceFooterNote")} defaultValue={profile.invoiceFooterNote} maxLength={200} rows={2} />
        </Field>
        <Field id={fid("receiptPaperMm")} label="Receipt paper width" required error={err("receiptPaperMm")} hint="The roll in your portable printer.">
          <NativeSelect {...controlProps(fid("receiptPaperMm"), err("receiptPaperMm"), true, "receiptPaperMm")} defaultValue={String(profile.receiptPaperMm)}>
            <option value="80">80 mm</option>
            <option value="58">58 mm</option>
          </NativeSelect>
        </Field>
        <label className="flex items-start gap-2 self-end text-sm">
          <input type="checkbox" name="showShopProfitOnInvoice" defaultChecked={profile.showShopProfitOnInvoice} className="mt-0.5 size-4 accent-foreground" />
          Show the estimated shop margin on the A4 invoice
        </label>
      </FormSection>
      <div className="flex justify-end">
        <Button type="submit" className="h-9 px-4" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Save business profile
        </Button>
      </div>
    </form>
  );
}
