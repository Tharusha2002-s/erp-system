"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ClipboardList, Info, Loader2, Lock, MapPin, Phone, Store, Trash2, User } from "lucide-react";
import { cn } from "cn";
import { Field, FormSection, controlProps } from "@/components/forms/field";
import { FormAlert } from "@/components/forms/form-alert";
import { FreshOnNavigate, useFieldIds } from "@/components/forms/fresh-on-navigate";
import { SearchCombobox } from "@/components/forms/search-combobox";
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
import { searchDeliveryShops } from "@/lib/deliveries/actions";
import type { DeliveryShopOption } from "@/lib/deliveries/queries";
import { add, parseFixed, toPlainString, zero } from "@/lib/fixed-decimal";
import { formatMoney, formatQuantity, formatUnitPrice } from "@/lib/format";
import { type OrderFormState, searchProductsForOrder } from "@/lib/orders/actions";
import type { OrderProductOption } from "@/lib/orders/queries";
import { orderLineTotal, quantityProblem } from "@/lib/orders/rules";

type Line = { key: string; product: OrderProductOption; quantity: string; unitPrice: string };

export function OrderForm(props: Parameters<typeof OrderFormInner>[0]) {
  return (
    <FreshOnNavigate>
      <OrderFormInner {...props} />
    </FreshOnNavigate>
  );
}

/**
 * Collect a shop's order (T132, first visit): shop, products, quantities and
 * selling prices, with live totals. Confirming saves the order only: no stock,
 * sale, payment or balance changes. The shop's current outstanding is shown
 * here for reference and is never printed on the order confirmation.
 */
function OrderFormInner({
  action,
  requestId,
  today,
  currency,
  shop: initialShop,
}: {
  action: (state: OrderFormState, formData: FormData) => Promise<OrderFormState>;
  requestId: string;
  today: string;
  currency: string;
  shop: DeliveryShopOption | null;
}) {
  const { state, pending, onSubmit } = useFormAction(action, {} as OrderFormState);
  const fid = useFieldIds();
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fieldErrors ?? {};
  const err = (key: string) => errors[key]?.[0];
  const money = (value: string) => formatMoney(value, currency);
  const [shop, setShop] = useState<DeliveryShopOption | null>(initialShop);
  const [lines, setLines] = useState<Line[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const addProduct = (product: OrderProductOption) =>
    setLines((all) => [...all, { key: `${product.id}-${Date.now()}`, product, quantity: "", unitPrice: product.price ?? "" }]);
  const update = (key: string, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const remove = (key: string) => setLines((all) => all.filter((l) => l.key !== key));

  const figures = lines.map((line) => {
    const qtyProblem = line.quantity ? quantityProblem(line.quantity.replace(/[,\s]/g, ""), line.product.allowsDecimal) : null;
    const price = parseFixed(line.unitPrice.replace(/[,\s]/g, ""), 2, 12);
    const priceProblem = line.unitPrice && (!price || price.units === 0n) ? "Enter a price more than 0 (up to 2 decimals)." : null;
    const total = !qtyProblem && line.quantity && price && price.units > 0n ? orderLineTotal(line.quantity.replace(/[,\s]/g, ""), line.unitPrice.replace(/[,\s]/g, "")) : null;
    return { qtyProblem, priceProblem, total };
  });
  const total = toPlainString(figures.reduce((sum, f) => (f.total ? add(sum, parseFixed(f.total, 2, 13)!) : sum), zero(2)));
  const payload = JSON.stringify(lines.map((l) => ({ productId: l.product.id, quantity: l.quantity.replace(/[,\s]/g, ""), unitPrice: l.unitPrice.replace(/[,\s]/g, "") })));

  const review = () => {
    if (!shop) return setLocalError("Choose the shop.");
    if (lines.length === 0) return setLocalError("Add at least one product.");
    const bad = figures.findIndex((f, i) => !f.total || f.qtyProblem || f.priceProblem || !lines[i].quantity);
    if (bad >= 0) return setLocalError(`${lines[bad].product.nameEn}: enter the quantity and the selling price.`);
    setLocalError(null);
    setConfirmOpen(true);
  };

  return (
    <form ref={formRef} onSubmit={onSubmit} className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]" noValidate data-testid="order-form">
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="shopId" value={shop?.id ?? ""} />
      <input type="hidden" name="lines" value={payload} />

      <div className="flex min-w-0 flex-col gap-6">
        <FormAlert error={localError ?? state.error ?? err("form") ?? err("lines")} fieldErrorCount={Object.keys(errors).filter((k) => k !== "form").length} />
        <p className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          An order is not a sale: no stock is taken, no payment is taken and the shop&apos;s balance doesn&apos;t change. The sale happens when you deliver it.
        </p>

        {/* ------------------------------------------------------------ shop --- */}
        <section className="flex flex-col gap-3 rounded-xl border bg-card p-4" aria-labelledby={fid("shop-title")}>
          <h2 id={fid("shop-title")} className="text-sm font-semibold">
            Shop
          </h2>
          {shop ? (
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-start sm:justify-between" data-testid="order-shop">
              <div className="flex min-w-0 flex-col gap-1 text-sm">
                <span className="flex items-center gap-2 text-base font-semibold">
                  <Store className="size-4 text-muted-foreground" aria-hidden />
                  {shop.name}
                </span>
                {shop.ownerName && (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <User className="size-3.5" aria-hidden />
                    {shop.ownerName}
                  </span>
                )}
                {shop.phone && (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Phone className="size-3.5" aria-hidden />
                    {shop.phone}
                  </span>
                )}
                {(shop.address || shop.city) && (
                  <span className="flex items-start gap-2 text-muted-foreground">
                    <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {[shop.address, shop.city].filter(Boolean).join(", ")}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
                <span className="text-xs text-muted-foreground">Outstanding now</span>
                <span className="text-lg font-semibold tabular-nums" data-testid="order-shop-outstanding">
                  {money(shop.outstanding)}
                </span>
                <span className="flex max-w-56 items-start gap-1.5 text-xs text-muted-foreground sm:text-right">
                  <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  For your reference only: never printed on the order.
                </span>
                <Button type="button" variant="outline" size="sm" onClick={() => setShop(null)}>
                  Change shop
                </Button>
              </div>
            </div>
          ) : (
            <SearchCombobox<DeliveryShopOption>
              label="Search shops"
              placeholder="Search shop name, owner, town or phone"
              search={searchDeliveryShops}
              getKey={(s) => s.id}
              onSelect={setShop}
              invalid={Boolean(err("shopId"))}
              emptyText="No active shop matches."
              renderOption={(s) => (
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{s.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{[s.ownerName, s.city, s.phone].filter(Boolean).join(" · ")}</span>
                </span>
              )}
            />
          )}
          {err("shopId") && <p className="text-sm text-destructive">{err("shopId")}</p>}
        </section>

        {/* -------------------------------------------------------- products --- */}
        <section className="flex flex-col gap-3 rounded-xl border bg-card p-4" aria-labelledby={fid("products-title")}>
          <h2 id={fid("products-title")} className="text-sm font-semibold">
            Products
          </h2>
          <SearchCombobox<OrderProductOption>
            label="Search products to order"
            placeholder="Add a product: search English or Sinhala name, or code"
            search={searchProductsForOrder}
            getKey={(p) => p.id}
            onSelect={addProduct}
            disabledReason={(p) => (lines.some((l) => l.product.id === p.id) ? "Already on this order" : null)}
            emptyText="No active product matches."
            renderOption={(p) => (
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">
                  {p.nameEn}
                  {p.nameSi && <span className="text-muted-foreground"> · {p.nameSi}</span>}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {[p.sku, `${formatQuantity(p.available)} ${p.unit} in stock`, p.price ? `last price ${formatUnitPrice(p.price)}` : null].filter(Boolean).join(" · ")}
                </span>
              </span>
            )}
          />
          {lines.length === 0 ? (
            <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">No products yet. Search above to add the shop&apos;s order.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {lines.map((line, i) => (
                <li key={line.key} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_8rem_9rem_8rem_auto] sm:items-end" data-testid="order-line">
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">{line.product.nameEn}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[line.product.nameSi, line.product.sku, `${formatQuantity(line.product.available)} ${line.product.unit} in stock now`].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                  <Field id={fid(`q${i}`)} label={`Quantity (${line.product.unit})`} required error={figures[i].qtyProblem ?? err(`lines.${i}.quantity`)}>
                    <Input
                      {...controlProps(fid(`q${i}`), figures[i].qtyProblem ?? err(`lines.${i}.quantity`))}
                      name={undefined}
                      value={line.quantity}
                      onChange={(event) => update(line.key, { quantity: event.target.value })}
                      inputMode="decimal"
                      autoComplete="off"
                      className="text-right tabular-nums"
                    />
                  </Field>
                  <Field id={fid(`p${i}`)} label="Selling price / unit" required error={figures[i].priceProblem ?? err(`lines.${i}.unitPrice`)}>
                    <Input
                      {...controlProps(fid(`p${i}`), figures[i].priceProblem ?? err(`lines.${i}.unitPrice`))}
                      name={undefined}
                      value={line.unitPrice}
                      onChange={(event) => update(line.key, { unitPrice: event.target.value })}
                      inputMode="decimal"
                      autoComplete="off"
                      className="text-right tabular-nums"
                    />
                  </Field>
                  <div className="flex flex-col gap-2">
                    <span className="text-sm font-medium">Subtotal</span>
                    <span className="flex h-9 items-center justify-end font-medium tabular-nums" data-testid="order-line-total">
                      {figures[i].total ? money(figures[i].total!) : "—"}
                    </span>
                  </div>
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${line.product.nameEn}`} onClick={() => remove(line.key)}>
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <FormSection title="Order details" description="The date the shop ordered. Notes are for you only, never printed.">
          <Field id={fid("orderDate")} label="Order date" required error={err("orderDate")}>
            <Input {...controlProps(fid("orderDate"), err("orderDate"), false, "orderDate")} type="date" defaultValue={today} max={today} />
          </Field>
          <Field id={fid("notes")} label="Notes" error={err("notes")} className="sm:col-span-2">
            <Textarea {...controlProps(fid("notes"), err("notes"), false, "notes")} maxLength={1000} rows={2} />
          </Field>
        </FormSection>
      </div>

      {/* ----------------------------------------------------------- summary --- */}
      <aside className="flex flex-col gap-4 rounded-xl border bg-card p-4 xl:sticky xl:top-20" aria-label="Order summary" data-testid="order-summary">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <ClipboardList className="size-4" aria-hidden />
          Order summary
        </h2>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Products</dt>
          <dd className="text-right tabular-nums">{lines.length}</dd>
          <dt className="border-t pt-1.5 font-semibold">Expected total</dt>
          <dd className="border-t pt-1.5 text-right text-base font-semibold tabular-nums" data-testid="order-total">
            {money(total)}
          </dd>
          <dt className="text-muted-foreground">Payment</dt>
          <dd className="text-right text-muted-foreground">At delivery</dd>
        </dl>
        <div className="flex flex-col gap-2">
          <Button type="button" className="h-10" onClick={review} disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {pending ? "Saving order…" : "Review order"}
          </Button>
          <Button asChild variant="outline" className="h-9">
            <Link href="/orders">Cancel</Link>
          </Button>
        </div>
      </aside>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="sm:max-w-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm the order for {shop?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The order is saved as Pending delivery. No stock, payment or balance changes now: they happen when you deliver it. You can print the order confirmation next.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-[50vh] overflow-auto rounded-lg border" data-testid="order-review">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Product</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {lines.map((line, i) => (
                  <tr key={line.key}>
                    <td className="px-3 py-2 font-medium">{line.product.nameEn}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatQuantity(line.quantity)} {line.product.unit}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatUnitPrice(line.unitPrice)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{figures[i].total ? money(figures[i].total!) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={cn("ml-auto text-sm font-semibold tabular-nums")} data-testid="order-review-total">
            Expected total {money(total)}
          </p>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <Button
              type="button"
              onClick={() => {
                setConfirmOpen(false);
                formRef.current?.requestSubmit();
              }}
            >
              Confirm order
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
