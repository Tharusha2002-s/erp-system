"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Tags } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { useFieldIds } from "@/components/forms/fresh-on-navigate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { setBatchRetailPrice } from "@/lib/inventory/actions";

/**
 * Changes the shop retail price future deliveries from one batch start with.
 * The buying price is never editable, and invoices already issued keep their
 * own prices. The server validates and audits it.
 */
export function BatchPricesDialog({ batchId, batchNumber, retail, unit }: { batchId: string; batchNumber: string; retail: string | null; unit: string }) {
  const [open, setOpen] = useState(false);
  const [retailValue, setRetail] = useState(retail ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const fid = useFieldIds();

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await setBatchRetailPrice(batchId, retailValue);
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
          setRetail(retail ?? "");
          setError(null);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className="h-9 px-3">
          <Tags aria-hidden />
          Edit shop retail price
        </Button>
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
            <DialogTitle>Shop retail price for batch {batchNumber}</DialogTitle>
            <DialogDescription>
              Future deliveries from this batch start with this price (you can still change it on a delivery). Invoices already issued keep their own prices. The buying price
              can&apos;t be changed.
            </DialogDescription>
          </DialogHeader>
          <FormAlert error={error ?? undefined} />
          <Field id={fid("retail")} label={`Shop retail price / ${unit}`} hint="Leave empty if there is none.">
            <Input
              id={fid("retail")}
              inputMode="decimal"
              value={retailValue}
              onChange={(event) => setRetail(event.target.value)}
              aria-describedby={`${fid("retail")}-hint`}
              autoComplete="off"
              maxLength={16}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              Save price
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
