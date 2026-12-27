"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, Info, Loader2, PackagePlus, Trash2 } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { useFormAction } from "@/components/forms/use-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { type Fixed, add, compare, lineTotal, parseFixed, subtract, sum, toPlainString, zero } from "@/lib/fixed-decimal";
import { formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import type { ProductOption, PurchaseFormState } from "@/lib/purchases/actions";
import { ALREADY_PAID, PAYMENT_METHODS } from "@/lib/purchases/validation";
import { ALREADY_PAID_TEXT, type PaymentKind, PaymentKindChoice } from "./payment-kind";
import { ProductPicker } from "./product-picker";

export type PurchaseFormMode = "create" | "edit-draft" | "edit-ordered";

export type PurchaseFormInitial = {
  supplierId: string;
  purchaseDate: string;
  supplierInvoiceRef: string;
  notes: string;
  paid: string;
  /** Ordered as "Already paid" before the ERP (T122): an edit keeps it fully paid at the new total. */
  alreadyPaid?: boolean;
  lines: { product: ProductOption; quantity: string; unitCost: string; recommendedRetailPrice: string }[];
};

type Line = PurchaseFormInitial["lines"][number] & { key: string };

const METHOD_LABEL: Record<(typeof PAYMENT_METHODS)[number], string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  CARD: "Card",
  CHEQUE: "Cheque",
  OTHER: "Other",
};

const toMoney = (value: Fixed | null) => (value ? formatMoney(Number(value.units) / 10 ** value.scale) : "—");

export function PurchaseForm(props: Parameters<typeof PurchaseFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <PurchaseFormInner {...props} />
    </FreshOnNavigate>
  );
}

function PurchaseFormInner({
  mode,
  action,
  suppliers,
  today,
  initial,
  cancelHref,
}: {
  mode: PurchaseFormMode;
  action: (state: PurchaseFormState, formData: FormData) => Promise<PurchaseFormState>;
  suppliers: { id: string; name: string; isActive: boolean }[];
  today: string;
  initial: PurchaseFormInitial;
  cancelHref: string;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as PurchaseFormState);
  const fid = useFieldIds();
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];

  const [supplierId, setSupplierId] = useState(initial.supplierId);
  const [lines, setLines] = useState<Line[]>(() => initial.lines.map((line, i) => ({ ...line, key: `initial-${i}` })));
  const [amountPaid, setAmountPaid] = useState("0");
  const [paymentKind, setPaymentKind] = useState<PaymentKind>("credit");

  const update = (key: string, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const remove = (key: string) => setLines((all) => all.filter((l) => l.key !== key));
  const addProduct = (product: ProductOption) =>
    setLines((all) => [
      ...all,
      {
        key: `${product.id}-${Date.now()}`,
        product,
        quantity: "",
        unitCost: product.lastUnitCost ?? "",
        recommendedRetailPrice: product.lastRetailPrice ?? "",
      },
    ]);

  // Live, exact totals (same arithmetic as the server; never floats).
  const computed = lines.map((line) => {
    const quantity = parseFixed(line.quantity, 3, 11);
    const cost = parseFixed(line.unitCost, 4, 10);
    const retail = parseFixed(line.recommendedRetailPrice, 2, 12);
    return {
      quantity,
      total: quantity && cost ? lineTotal(quantity, cost) : null,
      retailBelowCost: Boolean(cost && retail && retail.units > 0n && compare(retail, cost) < 0),
    };
  });
  const subtotal = sum(computed.map((c) => c.total ?? zero(2)), 2);
  const totalQuantity = computed.reduce((acc, c) => (c.quantity ? add(acc, c.quantity) : acc), zero(3));
  const incomplete = computed.some((c) => !c.total);
  const paid = parseFixed(amountPaid || "0", 2, 12);
  const linesPayload = JSON.stringify(
    lines.map((l) => ({
      productId: l.product.id,
      quantity: l.quantity,
      unitCost: l.unitCost,
      recommendedRetailPrice: l.recommendedRetailPrice,
    })),
  );
  const showPayment = mode !== "edit-ordered";

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
      <FormAlert error={state.error} fieldErrorCount={Object.keys(errors).length} />
      <input type="hidden" name="lines" value={linesPayload} />

      <FormSection title="Purchase" description="The purchase reference is created automatically when you save.">
        <Field id={fid("supplierId")} label="Supplier" required error={err("supplierId")}>
          <NativeSelect
            {...controlProps(fid("supplierId"), err("supplierId"), false, "supplierId")}
            value={supplierId}
            onChange={(event) => setSupplierId(event.target.value)}
          >
            <option value="">Choose a supplier</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.isActive ? "" : " (inactive)"}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id={fid("purchaseDate")} label="Purchase date" required error={err("purchaseDate")}>
          <Input {...controlProps(fid("purchaseDate"), err("purchaseDate"), false, "purchaseDate")} type="date" defaultValue={initial.purchaseDate} max={today} />
        </Field>
        <Field id={fid("supplierInvoiceRef")} label="Supplier invoice / reference" error={err("supplierInvoiceRef")} hint="As printed on the supplier's bill.">
          <Input {...controlProps(fid("supplierInvoiceRef"), err("supplierInvoiceRef"), true, "supplierInvoiceRef")} defaultValue={initial.supplierInvoiceRef} maxLength={100} autoComplete="off" />
        </Field>
        <Field id={fid("notes")} label="Notes" error={err("notes")} className="sm:col-span-2">
          <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} defaultValue={initial.notes} maxLength={2000} rows={2} />
        </Field>
      </FormSection>

      <section className="flex flex-col gap-4 border-b pb-6" aria-labelledby={fid("lines-title")}>
        <div className="flex flex-col gap-1">
          <h2 id={fid("lines-title")} className="text-sm font-semibold">
            Products
          </h2>
          <p className="text-sm text-muted-foreground">
            Enter the <strong className="font-medium text-foreground">net</strong> buying price per unit (after any supplier discount): it becomes the batch cost used
            for stock value and profit. Each line becomes its own stock batch when the order is placed. The shop retail price is what deliveries from that batch
            start with (you can still change it on a delivery).
          </p>
        </div>

        <ProductPicker supplierId={supplierId} excludeIds={new Set(lines.map((l) => l.product.id))} onAdd={addProduct} />
        {err("lines") && (
          <p className="text-sm text-destructive" role="alert">
            {err("lines")}
          </p>
        )}

        {lines.length === 0 ? (
          <div className="rounded-xl border border-dashed">
            <EmptyState icon={PackagePlus} title="No products yet" description="Search above to add the products on this purchase." compact />
          </div>
        ) : (
          <ol className="flex flex-col gap-3" data-testid="purchase-lines">
            {lines.map((line, index) => {
              const id = (field: string) => fid(`line-${line.key}-${field}`);
              const lineErr = (field: string) => err(`lines.${index}.${field}`);
              const calc = computed[index];
              return (
                <li key={line.key} className="rounded-xl border bg-background p-3" data-testid="purchase-line">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col">
                      <span className="font-medium">
                        {index + 1}. {line.product.nameEn}
                        {line.product.nameSi && (
                          <span className="ml-2 font-normal text-muted-foreground" lang="si">
                            {line.product.nameSi}
                          </span>
                        )}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {[line.product.sku, `unit: ${line.product.unit}`, line.product.lastUnitCost ? `last bought at Rs. ${formatUnitPrice(line.product.lastUnitCost)}` : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {lineErr("productId") && <span className="text-sm text-destructive">{lineErr("productId")}</span>}
                    </div>
                    <Button type="button" variant="ghost" size="icon" onClick={() => remove(line.key)} aria-label={`Remove ${line.product.nameEn}`}>
                      <Trash2 />
                    </Button>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                    <LineInput
                      id={id("quantity")}
                      label={`Quantity (${line.product.unit})`}
                      value={line.quantity}
                      error={lineErr("quantity")}
                      inputMode={line.product.allowsDecimal ? "decimal" : "numeric"}
                      onChange={(value) => update(line.key, { quantity: value })}
                      autoFocus={line.quantity === "" && index === lines.length - 1}
                    />
                    <LineInput
                      id={id("unitCost")}
                      label="Buying price / unit"
                      value={line.unitCost}
                      error={lineErr("unitCost")}
                      onChange={(value) => update(line.key, { unitCost: value })}
                    />
                    <LineInput
                      id={id("retail")}
                      label="Shop retail price (optional)"
                      value={line.recommendedRetailPrice}
                      error={lineErr("recommendedRetailPrice")}
                      hint={calc.retailBelowCost ? "Below the buying price" : undefined}
                      onChange={(value) => update(line.key, { recommendedRetailPrice: value })}
                    />
                    <div className="flex flex-col gap-2">
                      <span className="text-sm font-medium">Line total</span>
                      <span className="flex h-9 items-center justify-end rounded-lg bg-muted px-2.5 text-sm font-medium tabular-nums" data-testid="line-total">
                        {toMoney(calc.total)}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        <dl className="ml-auto grid w-full max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm" data-testid="purchase-totals">
          <dt className="text-muted-foreground">Lines</dt>
          <dd className="text-right tabular-nums">{lines.length}</dd>
          <dt className="text-muted-foreground">Total quantity (all units)</dt>
          <dd className="text-right tabular-nums">{formatQuantity(Number(totalQuantity.units) / 1000)}</dd>
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd className="text-right tabular-nums" data-testid="subtotal">
            {formatMoney(Number(subtotal.units) / 100)}
          </dd>
          <dt className="text-muted-foreground">Discount</dt>
          <dd className="text-right text-muted-foreground tabular-nums">Included in buying prices</dd>
          <dt className="border-t pt-1.5 font-semibold">Grand total</dt>
          <dd className="border-t pt-1.5 text-right text-base font-semibold tabular-nums" data-testid="grand-total">
            {formatMoney(Number(subtotal.units) / 100)}
          </dd>
          {incomplete && lines.length > 0 && (
            <dd className="col-span-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Info className="size-3.5" aria-hidden />
              Lines without a valid quantity and price aren&apos;t counted yet.
            </dd>
          )}
        </dl>
      </section>

      {showPayment ? (
        <FormSection title="Payment" description="Only recorded when you place the order. Saving a draft records no payment.">
          <PaymentKindChoice value={paymentKind} onChange={setPaymentKind} className="sm:col-span-2" />
          {paymentKind === ALREADY_PAID && (
            <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm sm:col-span-2" data-testid="already-paid-note">
              <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                {ALREADY_PAID_TEXT} The full total ({incomplete ? "—" : formatMoney(toPlainString(subtotal))}) is recorded as paid; the supplier is owed nothing. Receive the
                goods with a GRN as usual.
              </span>
            </p>
          )}
          {paymentKind === "credit" && (
            <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm sm:col-span-2" data-testid="credit-note">
              <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>No payment now: the full total ({incomplete ? "—" : formatMoney(toPlainString(subtotal))}) is owed to the supplier. No Money Out is recorded.</span>
            </p>
          )}
          {paymentKind === "partial" && (
            <Field id={fid("amountPaid")} label="Amount paid now" error={err("amountPaid")}>
              <Input
                {...controlProps(fid("amountPaid"), err("amountPaid"), false, "amountPaid")}
                value={amountPaid}
                onChange={(event) => setAmountPaid(event.target.value)}
                inputMode="decimal"
                autoComplete="off"
              />
            </Field>
          )}
          {paymentKind === "full" && (
            <p className="self-end text-sm text-muted-foreground" data-testid="pay-now-amount">
              Paid now: <span className="font-medium text-foreground tabular-nums">{incomplete ? "—" : formatMoney(toPlainString(subtotal))}</span>
            </p>
          )}
          {(paymentKind === "full" || paymentKind === "partial") && (
            <>
              <Field id={fid("paymentMethod")} label="Payment method" error={err("paymentMethod")}>
                <NativeSelect {...controlProps(fid("paymentMethod"), err("paymentMethod"), false, "paymentMethod")} defaultValue="CASH">
                  {PAYMENT_METHODS.map((method) => (
                    <option key={method} value={method}>
                      {METHOD_LABEL[method]}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id={fid("paymentReference")} label="Payment reference" error={err("paymentReference")} hint="Cheque or transfer number.">
                <Input {...controlProps(fid("paymentReference"), err("paymentReference"), true, "paymentReference")} maxLength={100} autoComplete="off" />
              </Field>
            </>
          )}
          {paymentKind === "partial" && paid && paid.units > 0n && (
            <p className="self-end text-sm text-muted-foreground sm:col-span-1">
              Payable after ordering:{" "}
              <span className="font-medium text-foreground tabular-nums" data-testid="payable-after">
                {compare(paid, subtotal) > 0 ? "—" : formatMoney(toPlainString(subtract(subtotal, paid)))}
              </span>
            </p>
          )}
        </FormSection>
      ) : (
        <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {initial.alreadyPaid ? (
            <>
              This order is already placed and marked <span className="font-medium text-foreground">Already paid</span> (before the ERP). Saving replaces its lines (and their
              empty batches) and keeps it fully paid at the new total, with no cash payment.
            </>
          ) : (
            <>
              This order is already placed{Number(initial.paid) > 0 ? ` and Rs. ${initial.paid} has been paid` : ""}. Saving replaces its lines (and their empty batches); the
              new total can&apos;t be less than what has been paid.
            </>
          )}
        </p>
      )}

      <div className="sticky bottom-0 -mx-4 flex flex-wrap justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
        <Button asChild variant="outline" className="h-9 px-4">
          <Link href={cancelHref}>Cancel</Link>
        </Button>
        {mode === "edit-ordered" ? (
          <SubmitButton pending={pending} intent="draft" label="Save changes" />
        ) : (
          <>
            <SubmitButton pending={pending} intent="draft" label="Save draft" variant="outline" />
            <SubmitButton pending={pending} intent="order" label={mode === "create" ? "Place order" : "Save & place order"} />
          </>
        )}
      </div>
    </form>
  );
}

function SubmitButton({ pending, intent, label, variant = "default" }: { pending: boolean; intent: string; label: string; variant?: "default" | "outline" }) {
  return (
    <Button type="submit" name="intent" value={intent} variant={variant} className="h-9 px-4" disabled={pending}>
      {pending && <Loader2 className="animate-spin" aria-hidden />}
      {label}
    </Button>
  );
}

function LineInput({
  id,
  label,
  value,
  error,
  hint,
  inputMode = "decimal",
  onChange,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  error?: string;
  hint?: string;
  inputMode?: "decimal" | "numeric";
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        inputMode={inputMode}
        autoComplete="off"
        autoFocus={autoFocus}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className="h-9 text-right tabular-nums"
      />
      {error ? (
        <span id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-hint`} className="flex items-center gap-1 text-xs text-muted-foreground">
          <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden />
          {hint}
        </span>
      ) : null}
    </div>
  );
}
