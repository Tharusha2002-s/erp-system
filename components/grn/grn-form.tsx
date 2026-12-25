"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { AlertTriangle, CheckCheck, Loader2 } from "lucide-react";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { add, compare, lineTotal, parseFixed, subtract, sum, zero, type Fixed } from "@/lib/fixed-decimal";
import { formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import type { GrnFormState } from "@/lib/grn/actions";
import type { PurchaseForReceiving } from "@/lib/grn/queries";

type LineState = { received: string; damaged: string; rejected: string; closeLine: boolean; note: string };

const q = (value: string) => parseFixed(value || "0", 3, 11);
const num = (value: Fixed) => Number(value.units) / 10 ** value.scale;

export function GrnForm(props: Parameters<typeof GrnFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <GrnFormInner {...props} />
    </FreshOnNavigate>
  );
}

function GrnFormInner({
  purchase,
  requestId,
  action,
}: {
  purchase: PurchaseForReceiving;
  requestId: string;
  action: (state: GrnFormState, formData: FormData) => Promise<GrnFormState>;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as GrnFormState);
  const fid = useFieldIds();
  const formRef = useRef<HTMLFormElement>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];

  const open = purchase.lines.filter((l) => Number(l.remaining) > 0);
  const [lines, setLines] = useState<Record<string, LineState>>(() =>
    Object.fromEntries(open.map((l) => [l.id, { received: "", damaged: "0", rejected: "0", closeLine: false, note: "" }])),
  );
  const [adjustPayable, setAdjustPayable] = useState(true);
  const update = (id: string, patch: Partial<LineState>) => setLines((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const receiveAll = () => setLines((all) => Object.fromEntries(open.map((l) => [l.id, { ...all[l.id], received: l.remaining.replace(/\.?0+$/, "") || "0" }])));

  // Live figures with the same exact arithmetic as the server.
  const calc = open.map((line) => {
    const s = lines[line.id];
    const received = q(s.received);
    const damaged = q(s.damaged);
    const rejected = q(s.rejected);
    const remaining = parseFixed(line.remaining, 3, 11)!;
    const cost = parseFixed(line.unitCost, 4, 10)!;
    if (!received || !damaged || !rejected) return { line, valid: false as const };
    const notAccepted = add(damaged, rejected);
    const accepted = compare(notAccepted, received) > 0 ? null : subtract(received, notAccepted);
    const short = compare(received, remaining) > 0 ? null : subtract(remaining, received);
    return {
      line,
      valid: true as const,
      received,
      accepted,
      notAccepted,
      short,
      over: compare(received, remaining) > 0,
      acceptedValue: accepted ? lineTotal(accepted, cost) : null,
      rejectedValue: lineTotal(notAccepted, cost),
      closedValue: s.closeLine && short ? lineTotal(short, cost) : zero(2),
      involved: received.units > 0n || notAccepted.units > 0n || s.closeLine,
    };
  });
  const involved = calc.filter((c) => c.valid && c.involved);
  const total = (pick: (c: Extract<(typeof calc)[number], { valid: true }>) => Fixed | null) =>
    sum(involved.map((c) => (c.valid ? pick(c) ?? zero(3) : zero(3))), 3);
  const totalReceived = total((c) => c.received);
  const totalAccepted = total((c) => c.accepted);
  const totalNotAccepted = total((c) => c.notAccepted);
  const acceptedValue = sum(involved.map((c) => (c.valid && c.acceptedValue ? c.acceptedValue : zero(2))), 2);
  const deduction = sum(involved.map((c) => (c.valid ? add(c.closedValue, adjustPayable ? c.rejectedValue : zero(2)) : zero(2))), 2);

  const payload = JSON.stringify(open.map((l) => ({ purchaseLineId: l.id, ...lines[l.id] })));

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={state.error ?? err("form")} fieldErrorCount={Object.keys(errors).filter((k) => k !== "form").length} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="lines" value={payload} />
      {adjustPayable && <input type="hidden" name="adjustPayable" value="on" />}

      <FormSection title="Delivery" description="When the goods physically arrived, and the supplier's delivery note.">
        <Field id={fid("receivedAt")} label="Received date and time" required error={err("receivedAt")}>
          <Input {...controlProps(fid("receivedAt"), err("receivedAt"), false, "receivedAt")} type="datetime-local" defaultValue={purchase.nowLocal} max={`${purchase.today}T23:59`} />
        </Field>
        <Field id={fid("deliveryReference")} label="Supplier delivery note / invoice" error={err("deliveryReference")}>
          <Input {...controlProps(fid("deliveryReference"), err("deliveryReference"), false, "deliveryReference")} maxLength={100} autoComplete="off" />
        </Field>
        <Field id={fid("notes")} label="Notes" error={err("notes")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} maxLength={2000} rows={2} />
        </Field>
      </FormSection>

      <section className="flex flex-col gap-4 border-b pb-6" aria-labelledby={fid("items")}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 id={fid("items")} className="text-sm font-semibold">
              Received products
            </h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Enter what physically arrived. Damaged and rejected units are recorded but <strong className="font-medium text-foreground">never added to stock</strong>; only the
              accepted quantity goes into the product&apos;s batch. Leave a line empty if nothing arrived.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={receiveAll}>
            <CheckCheck aria-hidden />
            Receive all remaining
          </Button>
        </div>
        {err("lines") && (
          <p className="text-sm text-destructive" role="alert">
            {err("lines")}
          </p>
        )}

        <ol className="flex flex-col gap-3">
          {open.map((line, index) => {
            const s = lines[line.id];
            const c = calc[index];
            const id = (f: string) => fid(`${line.id}-${f}`);
            const e = (f: string) => err(`lines.${index}.${f}`);
            const showClose = c.valid && c.short && c.short.units > 0n && c.received.units < parseFixed(line.remaining, 3, 11)!.units;
            return (
              <li key={line.id} className="rounded-xl border bg-background p-3" data-testid="grn-line">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-medium">
                      {index + 1}. {line.nameEn}
                      {line.nameSi && (
                        <span className="ml-2 font-normal text-muted-foreground" lang="si">
                          {line.nameSi}
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {[
                        line.sku,
                        line.batchNumber ? `batch ${line.batchNumber}` : null,
                        `buying price Rs. ${formatUnitPrice(line.unitCost)}`,
                        Number(line.sellingPrice) > 0 ? `selling Rs. ${formatUnitPrice(line.sellingPrice)}` : null,
                        line.retailPrice ? `shop retail Rs. ${formatUnitPrice(line.retailPrice)}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <dl className="grid grid-cols-3 gap-x-4 text-right text-xs" data-testid="grn-line-quantities">
                    <dt className="text-muted-foreground">Ordered</dt>
                    <dt className="text-muted-foreground">Received before</dt>
                    <dt className="text-muted-foreground">Remaining</dt>
                    <dd className="tabular-nums">
                      {formatQuantity(line.ordered)} {line.unit}
                    </dd>
                    <dd className="tabular-nums">
                      {formatQuantity(line.received)} {line.unit}
                    </dd>
                    <dd className="font-semibold tabular-nums">
                      {formatQuantity(line.remaining)} {line.unit}
                    </dd>
                  </dl>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-5">
                  <QtyInput id={id("received")} label="Received now" value={s.received} error={e("received")} onChange={(v) => update(line.id, { received: v })} decimal={line.allowsDecimal} placeholder="0" />
                  <QtyInput id={id("damaged")} label="Damaged" value={s.damaged} error={e("damaged")} onChange={(v) => update(line.id, { damaged: v })} decimal={line.allowsDecimal} />
                  <QtyInput id={id("rejected")} label="Rejected" value={s.rejected} error={e("rejected")} onChange={(v) => update(line.id, { rejected: v })} decimal={line.allowsDecimal} />
                  <Readout label="Accepted into stock" testId="grn-accepted">
                    {c.valid && c.accepted ? `${formatQuantity(num(c.accepted))} ${line.unit}` : "—"}
                  </Readout>
                  <Readout label="Accepted value" testId="grn-accepted-value">
                    {c.valid && c.acceptedValue ? formatMoney(num(c.acceptedValue)) : "—"}
                  </Readout>
                </div>

                {c.valid && c.over && (
                  <p className="mt-2 text-sm text-destructive">More than the {formatQuantity(line.remaining)} {line.unit} still outstanding.</p>
                )}
                {c.valid && !c.accepted && <p className="mt-2 text-sm text-destructive">Damaged + rejected is more than the quantity received.</p>}

                <div className="mt-3 flex flex-col gap-2">
                  {showClose && (
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4 accent-foreground"
                        checked={s.closeLine}
                        onChange={(event) => update(line.id, { closeLine: event.target.checked })}
                        aria-describedby={id("close-hint")}
                      />
                      <span>
                        No more will be delivered: close the remaining {formatQuantity(num(c.short!))} {line.unit}
                        <span id={id("close-hint")} className="block text-xs text-muted-foreground">
                          Otherwise the shortfall stays outstanding for a later GRN.
                        </span>
                      </span>
                    </label>
                  )}
                  {e("closeLine") && <p className="text-sm text-destructive">{e("closeLine")}</p>}
                  <label htmlFor={id("note")} className="sr-only">
                    Discrepancy note for {line.nameEn}
                  </label>
                  <Input
                    id={id("note")}
                    value={s.note}
                    onChange={(event) => update(line.id, { note: event.target.value })}
                    placeholder="Discrepancy note (optional): e.g. 2 packs crushed in transit"
                    maxLength={500}
                    className="h-9"
                    aria-invalid={e("note") ? true : undefined}
                  />
                  {e("note") && <p className="text-sm text-destructive">{e("note")}</p>}
                </div>
              </li>
            );
          })}
        </ol>

        <dl className="ml-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm" data-testid="grn-totals">
          <dt className="text-muted-foreground">Products in this delivery</dt>
          <dd className="text-right tabular-nums">{involved.length}</dd>
          <dt className="text-muted-foreground">Received (all units)</dt>
          <dd className="text-right tabular-nums">{formatQuantity(num(totalReceived))}</dd>
          <dt className="text-muted-foreground">Damaged + rejected</dt>
          <dd className="text-right tabular-nums">{formatQuantity(num(totalNotAccepted))}</dd>
          <dt className="font-medium">Accepted into stock</dt>
          <dd className="text-right font-medium tabular-nums" data-testid="grn-total-accepted">
            {formatQuantity(num(totalAccepted))}
          </dd>
          <dt className="border-t pt-1.5 font-semibold">Accepted value</dt>
          <dd className="border-t pt-1.5 text-right font-semibold tabular-nums" data-testid="grn-total-value">
            {formatMoney(num(acceptedValue))}
          </dd>
        </dl>
      </section>

      <FormSection title="Supplier balance" description="Decision D2: you don't pay for goods you didn't accept.">
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="mt-0.5 size-4 accent-foreground" checked={adjustPayable} onChange={(event) => setAdjustPayable(event.target.checked)} />
          <span>
            Deduct the value of damaged and rejected goods from what we owe the supplier
            <span className="block text-xs text-muted-foreground">
              Closed shortfalls are always deducted. This delivery deducts <span className="font-medium text-foreground tabular-nums">{formatMoney(num(deduction))}</span> (never more than is
              still owed).
            </span>
          </span>
        </label>
      </FormSection>

      <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
        <Button asChild variant="outline" className="h-9 px-4">
          <Link href={`/purchases/${purchase.id}`}>Cancel</Link>
        </Button>
        <Button type="button" className="h-9 px-4" disabled={pending || involved.length === 0} onClick={() => setConfirmOpen(true)}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Confirm GRN
        </Button>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm this GRN?</AlertDialogTitle>
            <AlertDialogDescription>
              {formatQuantity(num(totalAccepted))} accepted unit(s) from {involved.length} product(s) will be added to stock and {purchase.number} will be updated.
              {totalNotAccepted.units > 0n ? ` ${formatQuantity(num(totalNotAccepted))} damaged/rejected unit(s) will not be added to stock.` : ""} A confirmed GRN can
              only be reversed by voiding it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {involved.some((c) => c.valid && c.over) && (
            <p className="flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="size-4" aria-hidden /> Some quantities exceed what is outstanding; the GRN will be rejected.
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Back</AlertDialogCancel>
            <Button
              onClick={() => {
                setConfirmOpen(false);
                formRef.current?.requestSubmit();
              }}
            >
              Confirm GRN
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

function QtyInput({
  id,
  label,
  value,
  error,
  onChange,
  decimal,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  decimal: boolean;
  placeholder?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        inputMode={decimal ? "decimal" : "numeric"}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className="h-9 text-right tabular-nums"
      />
      {error && (
        <span id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}

function Readout({ label, children, testId }: { label: string; children: React.ReactNode; testId: string }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex h-9 items-center justify-end rounded-lg bg-muted px-2.5 text-sm font-medium tabular-nums" data-testid={testId}>
        {children}
      </span>
    </div>
  );
}
