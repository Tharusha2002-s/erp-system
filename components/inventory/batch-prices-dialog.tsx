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
import { setBatchPrices } from "@/lib/inventory/actions";

/**
 * Changes the prices future deliveries from one batch start with (our selling
 * price, shop retail price). The buying price is never editable, and invoices
 * already issued keep their own prices. The server validates and audits it.
 */
export function BatchPricesDialog({ batchId, batchNumber, selling, retail, unit }: { batchId: string; batchNumber: string; selling: string; retail: string | null; unit: string }) {
  const [open, setOpen] = useState(false);
  const [sellingValue, setSelling] = useState(selling);
  const [retailValue, setRetail] = useState(retail ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const fid = useFieldIds();

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await setBatchPrices(batchId, sellingValue, retailValue);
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
          setSelling(Number(selling) > 0 ? Number(selling).toFixed(2) : "");
          setRetail(retail ?? "");
          setError(null);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className="h-9 px-3">
          <Tags aria-hidden />
          Edit selling prices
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
            <DialogTitle>Prices for batch {batchNumber}</DialogTitle>
            <DialogDescription>
              Future deliveries from this batch start with these prices (you can still change them on a delivery). Invoices already issued keep their own prices. The
              buying price can&apos;t be changed.
            </DialogDescription>
          </DialogHeader>
          <FormAlert error={error ?? undefined} />
          <Field id={fid("selling")} label={`Your selling price / ${unit}`} required>
            <Input id={fid("selling")} inputMode="decimal" value={sellingValue} onChange={(event) => setSelling(event.target.value)} autoComplete="off" maxLength={16} />
          </Field>
          <Field id={fid("retail")} label={`Shop retail price / ${unit}`} hint="Not below your selling price. Leave empty if there is none.">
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
              Save prices
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
