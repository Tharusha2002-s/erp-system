"use client";

import { type ReactNode, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { useFieldIds } from "@/components/forms/fresh-on-navigate";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/action-result";

/**
 * Confirmation with a mandatory reason, for voids and reversals. Nothing is
 * deleted; the server re-checks every rule and refuses a second attempt.
 */
export function ReasonDialog({
  id,
  action,
  trigger,
  icon,
  title,
  description,
  confirmLabel,
  keepLabel = "Keep it",
  destructive = true,
}: {
  id: string;
  action: (id: string, reason: string) => Promise<ActionResult>;
  trigger: string;
  icon?: ReactNode;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  keepLabel?: string;
  destructive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const fid = useFieldIds();

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const result = await action(id, reason);
      if (result.ok) {
        toast.success(result.message);
        setOpen(false);
        setReason("");
        router.refresh();
      } else {
        setError(result.error);
      }
    });

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="outline" className={destructive ? "h-9 px-3 text-destructive hover:text-destructive" : "h-9 px-3"}>
          {icon}
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <FormAlert error={error ?? undefined} />
        <Field id={fid("reason")} label="Reason" required>
          <Textarea id={fid("reason")} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            {keepLabel}
          </Button>
          <Button type="button" variant={destructive ? "destructive" : "default"} onClick={submit} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
