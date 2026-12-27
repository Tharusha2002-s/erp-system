"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, ClipboardCheck, Loader2, PackageOpen, Pencil, Printer } from "lucide-react";
import { toast } from "sonner";
import { Field, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { Decision } from "@/lib/purchases/rules";
import { type PurchaseFormState, cancelPurchase, placeOrder } from "@/lib/purchases/actions";
import { ALREADY_PAID, PAYMENT_METHODS } from "@/lib/purchases/validation";
import { type PaymentKind, PaymentKindChoice } from "./payment-kind";
import { printDocument } from "@/lib/native/print";

const METHOD_LABEL: Record<string, string> = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", CARD: "Card", CHEQUE: "Cheque", OTHER: "Other" };

/**
 * Detail-page actions. Each is offered only when the workflow rules allow it;
 * otherwise the reason is shown. The server re-checks every rule.
 */
export function PurchaseActions({
  id,
  number,
  total,
  cancelled,
  edit,
  placeOrder: canOrder,
  cancel,
  receive,
}: {
  id: string;
  number: string;
  total: string;
  /** Cancelled purchases already explain themselves in a banner. */
  cancelled: boolean;
  edit: Decision;
  placeOrder: Decision;
  cancel: Decision;
  receive: Decision;
}) {
  const reasons = cancelled ? [] : [edit, cancel].filter((d): d is { allowed: false; reason: string } => !d.allowed).map((d) => d.reason);
  const uniqueReasons = [...new Set(reasons)];
  return (
    <div className="flex flex-col gap-1.5 md:max-w-md md:items-end print:hidden">
      <div className="flex flex-wrap gap-2 md:justify-end">
        <Button variant="outline" className="h-9 px-3" onClick={() => void printDocument({ name: document.title })}>
          <Printer aria-hidden />
          Print
        </Button>
        {edit.allowed && (
          <Button asChild variant="outline" className="h-9 px-3">
            <Link href={`/purchases/${id}/edit`}>
              <Pencil aria-hidden />
              Edit
            </Link>
          </Button>
        )}
        {cancel.allowed && <CancelDialog id={id} number={number} />}
        {canOrder.allowed && <PlaceOrderDialog id={id} number={number} total={total} />}
        {receive.allowed && (
          <Button asChild className="h-9 px-3">
            <Link href={`/grn/new?purchase=${id}`}>
              <PackageOpen aria-hidden />
              Receive goods
            </Link>
          </Button>
        )}
      </div>
      {uniqueReasons.length > 0 && <p className="text-xs text-muted-foreground md:text-right">{uniqueReasons.join(" ")}</p>}
    </div>
  );
}

function PlaceOrderDialog({ id, number, total }: { id: string; number: string; total: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="h-9 px-3">
          <ClipboardCheck aria-hidden />
          Place order
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">{open && <PlaceOrderForm id={id} number={number} total={total} onCancel={() => setOpen(false)} />}</DialogContent>
    </Dialog>
  );
}

function PlaceOrderForm({ id, number, total, onCancel }: { id: string; number: string; total: string; onCancel: () => void }) {
  const { state, pending, onSubmit } = useFormAction<PurchaseFormState>(placeOrder.bind(null, id), {});
  const fid = useFieldIds();
  const err = (key: string) => state.fieldErrors?.[key]?.[0];
  const [paymentKind, setPaymentKind] = useState<PaymentKind>("now");
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Place order {number}?</DialogTitle>
        <DialogDescription>
          One empty stock batch is created per line. Stock increases only when goods are received through a GRN. Total: Rs. {total}.
        </DialogDescription>
      </DialogHeader>
      <FormAlert error={state.error} />
      <PaymentKindChoice value={paymentKind} onChange={setPaymentKind} />
      {paymentKind === ALREADY_PAID ? (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm" data-testid="already-paid-note">
          The full total (Rs. {total}) is recorded as already paid before the ERP: the supplier is owed nothing, and no payment, cash or Money Out is recorded.
        </p>
      ) : (
        <>
      <Field id={fid("amountPaid")} label="Amount paid now" error={err("amountPaid")} hint="Leave 0 to buy on credit.">
        <Input {...controlProps(fid("amountPaid"), err("amountPaid"), true, "amountPaid")} defaultValue="0" inputMode="decimal" autoComplete="off" />
      </Field>
      <Field id={fid("paymentMethod")} label="Payment method" error={err("paymentMethod")}>
        <NativeSelect {...controlProps(fid("paymentMethod"), err("paymentMethod"), false, "paymentMethod")} defaultValue="CASH">
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {METHOD_LABEL[m]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id={fid("paymentReference")} label="Payment reference" error={err("paymentReference")}>
        <Input {...controlProps(fid("paymentReference"), err("paymentReference"), false, "paymentReference")} maxLength={100} autoComplete="off" />
      </Field>
        </>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Place order
        </Button>
      </DialogFooter>
    </form>
  );
}

function CancelDialog({ id, number }: { id: string; number: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const fid = useFieldIds();

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const result = await cancelPurchase(id, reason);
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
        <Button variant="outline" className="h-9 px-3 text-destructive hover:text-destructive">
          <Ban aria-hidden />
          Cancel purchase
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel {number}?</DialogTitle>
          <DialogDescription>
            The purchase is kept for history but no longer counts as a supplier payable. Any payment made when the order was placed is voided and reversed in the
            cashbook. This can&apos;t be undone.
          </DialogDescription>
        </DialogHeader>
        <FormAlert error={error ?? undefined} />
        <Field id={fid("reason")} label="Reason" required>
          <Textarea id={fid("reason")} value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Keep purchase
          </Button>
          <Button type="button" variant="destructive" onClick={submit} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Cancel purchase
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
