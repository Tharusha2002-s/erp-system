"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { useFieldIds } from "@/components/forms/fresh-on-navigate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { voidGrn } from "@/lib/grn/actions";
import { printDocument } from "@/lib/native/print";

/** Print and (when allowed) void. The server re-checks every rule. */
export function GrnActions({ id, number, canVoid, voidBlockedReason }: { id: string; number: string; canVoid: boolean; voidBlockedReason: string | null }) {
  return (
    <div className="flex flex-col gap-1.5 md:max-w-md md:items-end print:hidden">
      <div className="flex flex-wrap gap-2 md:justify-end">
        <Button variant="outline" className="h-9 px-3" onClick={() => void printDocument({ name: document.title })}>
          <Printer aria-hidden />
          Print / PDF
        </Button>
        {canVoid && <VoidDialog id={id} number={number} />}
      </div>
      {voidBlockedReason && <p className="text-xs text-muted-foreground md:text-right">{voidBlockedReason}</p>}
    </div>
  );
}

function VoidDialog({ id, number }: { id: string; number: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const fid = useFieldIds();

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const result = await voidGrn(id, reason);
      if (result.ok) {
        toast.success(result.message);
        setOpen(false);
        router.refresh();
      } else {
        setError(result.error);
      }
    });

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-9 px-3 text-destructive hover:text-destructive">
          <Ban aria-hidden />
          Void GRN
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Void {number}?</DialogTitle>
          <DialogDescription>
            The accepted stock is removed from its batches, the purchase&apos;s received quantities go back, and any supplier-balance deductions from this GRN are
            reversed. The GRN stays on record marked VOID. This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <FormAlert error={error ?? undefined} />
        <Field id={fid("reason")} label="Reason" required>
          <Textarea id={fid("reason")} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Keep GRN
          </Button>
          <Button type="button" variant="destructive" onClick={submit} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Void GRN
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
