import { compare, parseFixed } from "@/lib/fixed-decimal";
import { isCalendarDay } from "@/lib/time";
import { orderLineTotal, orderTotal, quantityProblem } from "./rules";

/**
 * Server-side validation of a collected order (T132). Errors are keyed
 * "shopId", "orderDate", "lines", "lines.2.quantity"... Nothing the browser
 * calculated is trusted: line totals and the total are recomputed here.
 */

const MAX_MONEY = parseFixed("999999999999.99", 2)!;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Errors = Record<string, string[]>;
const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value.normalize("NFC").trim() : "");

export type OrderLineInput = { productId: string; quantity: string; unitPrice: string };
export type ValidOrderLine = OrderLineInput & { lineTotal: string };
export type ValidOrder = { requestId: string; shopId: string; orderDate: string; notes: string | null; lines: ValidOrderLine[]; total: string };

/** The lines field: JSON [{ productId, quantity, unitPrice }]. */
export function parseOrderLines(raw: string): OrderLineInput[] | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value) || value.length > 200) return null;
    return value.map((v) => {
      const o = (v ?? {}) as Record<string, unknown>;
      const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string).trim() : typeof o[k] === "number" ? String(o[k]) : "");
      return { productId: s("productId"), quantity: s("quantity").replace(/[,\s]/g, ""), unitPrice: s("unitPrice").replace(/[,\s]/g, "") };
    });
  } catch {
    return null;
  }
}

export function validateOrder(
  formData: FormData,
  context: {
    today: string;
    shop: { id: string; isActive: boolean } | null;
    products: Map<string, { isActive: boolean; allowsDecimal: boolean; nameEn: string }>;
  },
): { ok: true; value: ValidOrder } | { ok: false; errors: Errors } {
  const errors: Errors = {};
  const fail = (key: string, message: string) => void (errors[key] ??= []).push(message);

  const requestId = text(formData.get("requestId"));
  if (!UUID_RE.test(requestId)) fail("form", "This form has expired. Reload the page and try again.");

  const shopId = text(formData.get("shopId"));
  if (!context.shop || context.shop.id !== shopId) fail("shopId", "Choose the shop.");
  else if (!context.shop.isActive) fail("shopId", "This shop is inactive. Activate it before taking an order.");

  const orderDate = text(formData.get("orderDate"));
  if (!isCalendarDay(orderDate)) fail("orderDate", "Enter the order date.");
  else if (orderDate > context.today) fail("orderDate", "The order date can't be in the future.");
  else if (orderDate < "2000-01-01") fail("orderDate", "Enter a realistic date.");

  const notes = text(formData.get("notes"));
  if (notes.length > 1000) fail("notes", "Use 1,000 characters or fewer.");

  const lines = parseOrderLines(text(formData.get("lines")) || "[]");
  const valid: ValidOrderLine[] = [];
  if (!lines) fail("lines", "The order lines could not be read. Reload the page and try again.");
  else if (lines.length === 0) fail("lines", "Add at least one product.");
  else {
    const seen = new Set<string>();
    lines.forEach((line, i) => {
      const key = (field: string) => `lines.${i}.${field}`;
      const product = context.products.get(line.productId);
      if (!product) return fail(key("productId"), "Choose a product.");
      if (!product.isActive) return fail(key("productId"), `${product.nameEn} is inactive.`);
      if (seen.has(line.productId)) return fail(key("productId"), `${product.nameEn} is already on this order. Change its quantity instead.`);
      seen.add(line.productId);
      const problem = quantityProblem(line.quantity, product.allowsDecimal);
      if (problem) fail(key("quantity"), problem);
      const price = parseFixed(line.unitPrice, 2, 12);
      if (!price || price.units === 0n) fail(key("unitPrice"), "Enter the selling price (more than 0, up to 2 decimals).");
      if (problem || !price || price.units === 0n) return;
      const total = orderLineTotal(line.quantity, line.unitPrice);
      if (compare(parseFixed(total, 2, 13)!, MAX_MONEY) > 0) return fail(key("quantity"), "This line total is too large.");
      valid.push({ productId: line.productId, quantity: line.quantity, unitPrice: line.unitPrice, lineTotal: total });
    });
  }
  const total = orderTotal(valid);
  if (compare(parseFixed(total, 2, 13)!, MAX_MONEY) > 0) fail("lines", "The order total is too large.");

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { requestId, shopId, orderDate, notes: notes || null, lines: valid, total } };
}

/** A cancellation / closing reason (3-500 characters). */
export function orderReason(input: unknown): string | null {
  const reason = String(input ?? "").normalize("NFC").trim();
  return reason.length >= 3 && reason.length <= 500 ? reason : null;
}
