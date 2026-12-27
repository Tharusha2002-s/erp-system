"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { FormState } from "@/lib/action-result";

export type ContactField = {
  name: string;
  label: string;
  required?: boolean;
  /** "money": an amount in rupees (decimal keypad on phones). */
  type?: "text" | "email" | "tel" | "textarea" | "money";
  maxLength: number;
  hint?: string;
  wide?: boolean;
  autoComplete?: string;
  placeholder?: string;
};

export type ContactSection = { title: string; description?: string; fields: ContactField[] };

/** Shared create/edit form for suppliers and shops (config-driven fields). */
export function ContactForm(props: Parameters<typeof ContactFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <ContactFormInner {...props} />
    </FreshOnNavigate>
  );
}

function ContactFormInner({
  action,
  sections,
  initial,
  isActive,
  statusDescription,
  submitLabel,
  cancelHref,
  hidden,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  sections: ContactSection[];
  initial: Record<string, string>;
  isActive: boolean;
  statusDescription: string;
  submitLabel: string;
  cancelHref: string;
  /** Extra hidden fields, e.g. where to continue after saving. */
  hidden?: Record<string, string>;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as FormState);
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={state.error} fieldErrorCount={Object.keys(errors).length} />
      {Object.entries(hidden ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      {sections.map((section) => (
        <FormSection key={section.title} title={section.title} description={section.description}>
          {section.fields.map((field) => {
            const error = errors[field.name]?.[0];
            const props = {
              ...controlProps(fid(field.name), error, Boolean(field.hint), field.name),
              defaultValue: initial[field.name] ?? "",
              maxLength: field.maxLength,
              autoComplete: field.autoComplete ?? "off",
              placeholder: field.placeholder,
            };
            return (
              <Field
                key={field.name}
                id={fid(field.name)}
                label={field.label}
                required={field.required}
                hint={field.hint}
                error={error}
                className={field.wide ? "sm:col-span-2" : undefined}
              >
                {field.type === "textarea" ? (
                  <Textarea {...props} rows={3} />
                ) : (
                  <Input
                    {...props}
                    type={field.type === "email" ? "email" : field.type === "tel" ? "tel" : "text"}
                    inputMode={field.type === "tel" ? "tel" : field.type === "email" ? "email" : field.type === "money" ? "decimal" : undefined}
                    className={field.type === "money" ? "tabular-nums" : undefined}
                  />
                )}
              </Field>
            );
          })}
        </FormSection>
      ))}

      <FormSection title="Status" description={statusDescription}>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Switch id={fid("isActive")} name="isActive" defaultChecked={isActive} />
          <label htmlFor={fid("isActive")} className="text-sm font-medium">
            Active
          </label>
        </div>
      </FormSection>

      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
        <Button asChild variant="outline" className="h-9 px-4">
          <Link href={cancelHref}>Cancel</Link>
        </Button>
        <Button type="submit" className="h-9 px-4" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {pending ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
