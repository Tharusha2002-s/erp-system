"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, CopyPlus, FileText, Loader2, PencilLine, Printer } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { useFieldIds } from "@/components/forms/fresh-on-navigate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { voidDelivery } from "@/lib/deliveries/actions";

/** Print the shop invoice, edit it (T121), void it (when allowed) or start a corrected copy. The server re-checks every rule. */
export function DeliveryActions({
  id,
  number,
  voided,
  canEdit,
  canVoid,
  voidBlockedReason,
  paidNow,
}: {
  id: string;
  number: string;
  voided: boolean;
  canEdit: boolean;
  canVoid: boolean;
  voidBlockedReason: string | null;
  paidNow: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5 md:max-w-md md:items-end print:hidden">
      <div className="flex flex-wrap gap-2 md:justify-end">
        <Button asChild className="h-9 px-3">
          <Link href={`/deliveries/${id}/receipt`}>
            <Printer aria-hidden />
            Print receipt
          </Link>
        </Button>
        <Button asChild variant="outline" className="h-9 px-3">
          <Link href={`/deliveries/${id}/invoice`}>
            <FileText aria-hidden />
            A4 invoice
          </Link>
        </Button>
        {voided && (
          <Button asChild variant="outline" className="h-9 px-3">
            <Link href={`/deliveries/new?from=${id}`}>
              <CopyPlus aria-hidden />
              Copy to new delivery
            </Link>
          </Button>
        )}
        {!voided && canEdit && (
          <Button asChild variant="outline" className="h-9 px-3">
            <Link href={`/deliveries/${id}/edit`}>
              <PencilLine aria-hidden />
              Edit invoice
            </Link>
          </Button>
        )}
        {!voided && canVoid && <VoidDialog id={id} number={number} paidNow={paidNow} />}
      </div>
      {voidBlockedReason && <p className="text-xs text-muted-foreground md:text-right">{voidBlockedReason}</p>}
    </div>
  );
}

function VoidDialog({ id, number, paidNow }: { id: string; number: string; paidNow: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const fid = useFieldIds();

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const result = await voidDelivery(id, reason);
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
          Void delivery
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Void {number}?</DialogTitle>
          <DialogDescription>
            Every quantity goes back to the batch it came from{paidNow ? ", the payment taken with this delivery is voided and reversed in the cashbook," : ""} and the
            invoice stays on record marked VOID. This can&apos;t be undone. To correct the invoice instead, use “Edit invoice”.
          </DialogDescription>
        </DialogHeader>
        <FormAlert error={error ?? undefined} />
        <Field id={fid("reason")} label="Reason" required>
          <Textarea id={fid("reason")} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Keep delivery
          </Button>
          <Button type="button" variant="destructive" onClick={submit} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Void delivery
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
