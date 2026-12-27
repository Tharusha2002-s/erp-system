"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Field, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FinanceFormState } from "@/lib/finance/shop-actions";

export function OpeningBalanceForm(props: Parameters<typeof OpeningBalanceFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <OpeningBalanceFormInner {...props} />
    </FreshOnNavigate>
  );
}

/**
 * Adds the opening outstanding balance (T124) of a shop or supplier that has
 * none: one created before this feature, or after a wrong one was reversed /
 * voided. The server re-validates, locks the shop / supplier and refuses a
 * second opening balance; the request id makes a double click save once.
 */
function OpeningBalanceFormInner({
  party,
  action,
  requestId,
  cancelHref,
}: {
  party: "shop" | "supplier";
  action: (state: FinanceFormState, formData: FormData) => Promise<FinanceFormState>;
  requestId: string;
  cancelHref: string;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as FinanceFormState);
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <FormAlert error={state.error ?? err("form")} fieldErrorCount={Object.keys(errors).filter((k) => k !== "form").length} />
      <input type="hidden" name="requestId" value={requestId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id={fid("openingBalance")}
          label={party === "shop" ? "Opening outstanding balance (Rs.)" : "Opening outstanding payable (Rs.)"}
          required
          hint={party === "shop" ? "Added to what the shop owes. Not a sale: no profit, stock or cash." : "Added to what you owe the supplier. Not a purchase: no stock, expense or cash."}
          error={err("openingBalance")}
        >
          <Input
            {...controlProps(fid("openingBalance"), err("openingBalance"), true, "openingBalance")}
            inputMode="decimal"
            placeholder="0.00"
            autoComplete="off"
            maxLength={20}
            className="tabular-nums"
          />
        </Field>
        <Field id={fid("openingNote")} label="Opening balance note" hint="For example: balance from the old credit book." error={err("openingNote")}>
          <Input {...controlProps(fid("openingNote"), err("openingNote"), true, "openingNote")} maxLength={500} autoComplete="off" />
        </Field>
      </div>
      <div className="flex justify-end gap-2">
        <Button asChild variant="outline" className="h-9 px-4">
          <Link href={cancelHref}>Cancel</Link>
        </Button>
        <Button type="submit" className="h-9 px-4" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {pending ? "Saving…" : "Save opening balance"}
        </Button>
      </div>
    </form>
  );
}
