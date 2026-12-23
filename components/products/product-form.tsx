"use client";

import Link from "next/link";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { ProductFormState } from "@/lib/master-data/product-actions";
import type { ProductFormOptions } from "@/lib/master-data/products";
import { ImageField } from "./image-field";

export type ProductFormValues = {
  nameEn: string;
  nameSi: string;
  sku: string;
  description: string;
  categoryId: string;
  unitId: string;
  minimumStock: string;
  isActive: boolean;
  imageUrl: string | null;
};

export function ProductForm(props: Parameters<typeof ProductFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <ProductFormInner {...props} />
    </FreshOnNavigate>
  );
}

function ProductFormInner({
  action,
  options,
  initial,
  submitLabel,
  cancelHref,
  unitLocked = false,
}: {
  action: (state: ProductFormState, formData: FormData) => Promise<ProductFormState>;
  options: ProductFormOptions;
  initial: ProductFormValues;
  submitLabel: string;
  cancelHref: string;
  unitLocked?: boolean;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as ProductFormState);
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};
  const err = (key: keyof typeof errors) => errors[key]?.[0];
  const [unitId, setUnitId] = useState(initial.unitId);
  const unit = options.units.find((u) => u.id === unitId);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate encType="multipart/form-data">
      <FormAlert error={state.error} fieldErrorCount={Object.keys(errors).length} />

      <FormSection title="Names" description="The Sinhala name is printed on shop invoices; the English name is used when it's empty.">
        <Field id={fid("nameEn")} label="English name" required error={err("nameEn")}>
          <Input {...controlProps(fid("nameEn"), err("nameEn"), false, "nameEn")} defaultValue={initial.nameEn} maxLength={200} autoComplete="off" required />
        </Field>
        <Field id={fid("nameSi")} label="Sinhala name" error={err("nameSi")} hint="Example: සබන්">
          <Input {...controlProps(fid("nameSi"), err("nameSi"), true, "nameSi")} defaultValue={initial.nameSi} maxLength={200} autoComplete="off" lang="si" />
        </Field>
        <Field id={fid("sku")} label="Product code / SKU" error={err("sku")} hint="Unique. Saved in capitals, e.g. SOAP001.">
          <Input
            {...controlProps(fid("sku"), err("sku"), true, "sku")}
            defaultValue={initial.sku}
            maxLength={50}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="uppercase"
          />
        </Field>
        <Field id={fid("categoryId")} label="Category" error={err("categoryId")}>
          <NativeSelect {...controlProps(fid("categoryId"), err("categoryId"), false, "categoryId")} defaultValue={initial.categoryId}>
            <option value="">No category</option>
            {options.categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
                {category.isActive ? "" : " (inactive)"}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={fid("description")} label="Description" error={err("description")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("description"), err("description"), false, "description")} defaultValue={initial.description} maxLength={2000} rows={3} />
        </Field>
      </FormSection>

      <FormSection title="Stock" description="How the product is counted and when it counts as low stock.">
        <Field
          id={fid("unitId")}
          label="Unit of measurement"
          required
          error={err("unitId")}
          hint={unitLocked ? "Locked: this product already has stock or transactions." : undefined}
        >
          <NativeSelect
            {...controlProps(fid("unitId"), err("unitId"), unitLocked, "unitId")}
            value={unitId}
            onChange={(event) => setUnitId(event.target.value)}
            disabled={unitLocked}
            required
          >
            <option value="" disabled>
              Choose a unit
            </option>
            {options.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.symbol})
              </option>
            ))}
          </NativeSelect>
          {/* Disabled selects aren't submitted, so send the locked value explicitly. */}
          {unitLocked && <input type="hidden" name="unitId" value={unitId} />}
        </Field>
        <Field
          id={fid("minimumStock")}
          label="Minimum stock"
          required
          error={err("minimumStock")}
          hint={`Low-stock alert at or below this level${unit ? ` (${unit.symbol}${unit.allowsDecimal ? ", decimals allowed" : ", whole numbers"})` : ""}.`}
        >
          <Input
            {...controlProps(fid("minimumStock"), err("minimumStock"), true, "minimumStock")}
            defaultValue={initial.minimumStock}
            inputMode={unit?.allowsDecimal ? "decimal" : "numeric"}
            autoComplete="off"
          />
        </Field>
      </FormSection>

      <FormSection title="Photo" description="Stored in Cloudinary. Shown in product lists and selectors.">
        <ImageField id={fid("image")} currentUrl={initial.imageUrl} error={err("image")} />
      </FormSection>

      <FormSection title="Status" description="Inactive products stay in history but can't be used in new purchases or deliveries.">
        <div className="flex items-center gap-3 sm:col-span-2">
          <Switch id={fid("isActive")} name="isActive" defaultChecked={initial.isActive} />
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
