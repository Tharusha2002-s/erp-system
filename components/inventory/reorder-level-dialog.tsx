"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BellRing, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { useFieldIds } from "@/components/forms/fresh-on-navigate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { setReorderLevel } from "@/lib/inventory/actions";

/** Edits a product's reorder level (minimum stock). The server validates it. */
export function ReorderLevelDialog({
  productId,
  productName,
  current,
  unit,
  allowsDecimal,
  compact = false,
}: {
  productId: string;
  productName: string;
  current: string;
  unit: string;
  allowsDecimal: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const fid = useFieldIds();

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await setReorderLevel(productId, value);
      if (result.ok) {
        toast.success(result.message);
        setOpen(false);
        router.refresh();
      } else {
        setError(result.error);
      }
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (next) {
          setValue(current.replace(/\.?0+$/, "") || "0");
          setError(null);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        {compact ? (
          <Button variant="ghost" size="sm" className="h-8" aria-label={`Set reorder level for ${productName}`}>
            <BellRing aria-hidden />
            Set level
          </Button>
        ) : (
          <Button variant="outline" className="h-9 px-3">
            <BellRing aria-hidden />
            Set reorder level
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>Reorder level for {productName}</DialogTitle>
            <DialogDescription>
              The product shows as <strong>Low stock</strong> when the available quantity is at or below this level. Use 0 to be alerted only when it runs out.
            </DialogDescription>
          </DialogHeader>
          <FormAlert error={error ?? undefined} />
          <Field id={fid("level")} label={`Reorder level (${unit})`} required hint={allowsDecimal ? "Up to 3 decimals." : "Whole numbers only."}>
            <Input
              id={fid("level")}
              inputMode={allowsDecimal ? "decimal" : "numeric"}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-describedby={`${fid("level")}-hint`}
              autoComplete="off"
              maxLength={15}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              Save level
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
