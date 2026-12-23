"use client";

import { type ReactNode, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Field, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { type CategoryFormState, saveCategory } from "@/lib/master-data/category-actions";

/** Create (no category) or edit (with category) a category in a dialog. */
export function CategoryDialog({ category, trigger }: { category?: { id: string; name: string; isActive: boolean }; trigger: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        {/* Remount the form each time the dialog opens so it starts clean. */}
        {open && <CategoryForm category={category} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CategoryForm({ category, onDone }: { category?: { id: string; name: string; isActive: boolean }; onDone: () => void }) {
  const { state, pending, onSubmit } = useFormAction<CategoryFormState>(saveCategory.bind(null, category?.id ?? null), {});
  const nameError = state.fieldErrors?.name?.[0];
  const fid = useFieldIds();

  useEffect(() => {
    if (state.ok) {
      toast.success(state.message ?? "Saved.");
      onDone();
    }
  }, [state, onDone]);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{category ? "Edit category" : "New category"}</DialogTitle>
        <DialogDescription>Categories group products in lists, filters and reports.</DialogDescription>
      </DialogHeader>
      <FormAlert error={state.error} />
      <Field id={fid("name")} label="Category name" required error={nameError}>
        <Input {...controlProps(fid("name"), nameError, false, "name")} defaultValue={category?.name ?? ""} maxLength={100} autoComplete="off" autoFocus />
      </Field>
      <div className="flex items-center gap-3">
        <Switch id={fid("isActive")} name="isActive" defaultChecked={category?.isActive ?? true} />
        <label htmlFor={fid("isActive")} className="text-sm font-medium">
          Active
        </label>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {category ? "Save changes" : "Create category"}
        </Button>
      </DialogFooter>
    </form>
  );
}
