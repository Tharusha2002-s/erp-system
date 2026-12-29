"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, type FormState, GENERIC_ERROR, isUniqueViolation } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { getBusinessContext } from "@/lib/business-context";
import { sqlTable } from "@/lib/db/sql";
import { invoiceDisplayName } from "@/lib/deliveries/rules";
import { nextDocumentNumber } from "@/lib/document-numbers";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn, toDbDate } from "@/lib/time";
import { type OrderProductOption, listShopOpenOrders, searchOrderProducts } from "./queries";
import { orderReason, parseOrderLines, validateOrder } from "./validation";

/**
 * Shop orders (T132). Collecting an order writes ONLY the order: no stock,
 * sale, payment, receivable, cash or business balance changes. Cancelling and
 * closing change only its status, with who, when and why.
 */

export type OrderFormState = FormState;

class RuleError extends Error {}
class FieldErrors extends Error {
  constructor(public errors: Record<string, string[]>) {
    super("validation");
  }
}

function revalidateOrders(shopId?: string, orderId?: string) {
  revalidatePath("/orders");
  revalidatePath("/dashboard");
  if (shopId) revalidatePath(`/shops/${shopId}`);
  if (orderId) revalidatePath(`/orders/${orderId}`);
}

export async function searchProductsForOrder(q: string): Promise<OrderProductOption[]> {
  await verifySession();
  return searchOrderProducts(typeof q === "string" ? q : "");
}

/** "Confirm order": saves the order as collected, status Pending delivery. */
export async function createOrder(_prev: OrderFormState, formData: FormData): Promise<OrderFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  if (isUuid(requestId)) {
    const existing = await prisma.shopOrder.findUnique({ where: { requestId }, select: { id: true } });
    if (existing) redirect(`/orders/${existing.id}`);
  }

  let saved: { id: string; shopId: string };
  try {
    const { timezone } = await getBusinessContext();
    const today = calendarDateIn(timezone);
    const meta = await getRequestMeta();
    const shopId = String(formData.get("shopId") ?? "").trim();
    const productIds = [...new Set((parseOrderLines(String(formData.get("lines") ?? "[]")) ?? []).map((l) => l.productId).filter(isUuid))];
    const [shop, products] = await Promise.all([
      isUuid(shopId) ? prisma.shop.findUnique({ where: { id: shopId }, select: { id: true, name: true, ownerName: true, phone: true, address: true, city: true, isActive: true } }) : null,
      prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, nameEn: true, nameSi: true, isActive: true, unit: { select: { name: true, allowsDecimal: true } } } }),
    ]);
    const parsed = validateOrder(formData, {
      today,
      shop,
      products: new Map(products.map((p) => [p.id, { isActive: p.isActive, allowsDecimal: p.unit.allowsDecimal, nameEn: p.nameEn }])),
    });
    if (!parsed.ok) throw new FieldErrors(parsed.errors);
    const order = parsed.value;
    if (!shop) throw new RuleError("Choose a valid shop.");

    saved = await prisma.$transaction(async (tx) => {
      const already = await tx.shopOrder.findUnique({ where: { requestId: order.requestId }, select: { id: true, shopId: true } });
      if (already) return already;
      const orderNumber = await nextDocumentNumber(tx, "SHOP_ORDER", order.orderDate);
      const address = [shop.address, shop.city].map((part) => part?.trim()).filter(Boolean).join(", ") || null;
      const created = await tx.shopOrder.create({
        data: {
          orderNumber,
          shopId: shop.id,
          orderDate: toDbDate(order.orderDate),
          shopNameSnapshot: shop.name,
          shopOwnerNameSnapshot: shop.ownerName,
          shopPhoneSnapshot: shop.phone,
          shopAddressSnapshot: address,
          expectedTotal: order.total,
          notes: order.notes,
          requestId: order.requestId,
          createdById: user.id,
          lines: {
            create: order.lines.map((line, i) => {
              const product = products.find((p) => p.id === line.productId)!;
              return {
                lineNo: i + 1,
                productId: product.id,
                productNameEnSnapshot: product.nameEn,
                productNameSiSnapshot: product.nameSi,
                invoiceDisplayNameSnapshot: invoiceDisplayName(product.nameSi, product.nameEn),
                unitNameSnapshot: product.unit.name,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                lineTotal: line.lineTotal,
              };
            }),
          },
        },
        select: { id: true, shopId: true },
      });
      await writeAuditLog(
        {
          actorId: user.id,
          action: "order.create",
          entityType: "shop_order",
          entityId: created.id,
          after: { orderNumber, shop: shop.name, date: order.orderDate, expectedTotal: order.total, lines: order.lines.map((l) => ({ product: products.find((p) => p.id === l.productId)?.nameEn, quantity: l.quantity, unitPrice: l.unitPrice })) },
          ...meta,
        },
        tx,
      );
      return created;
    });
  } catch (error) {
    if (error instanceof FieldErrors) return { fieldErrors: error.errors };
    if (error instanceof RuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const existing = await prisma.shopOrder.findUnique({ where: { requestId }, select: { id: true } });
      if (existing) redirect(`/orders/${existing.id}`);
    }
    console.error("[orders] create failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateOrders(saved.shopId, saved.id);
  redirect(`/orders/${saved.id}?notice=order-created`);
}

/** Locks one order row (the same order is never closed, cancelled and delivered at once). */
async function lockOrder(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], id: string) {
  await tx.$queryRaw`SELECT id FROM ${sqlTable("shop_orders")} WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.shopOrder.findUnique({
    where: { id },
    select: { id: true, orderNumber: true, shopId: true, status: true, _count: { select: { deliveries: { where: { status: "POSTED" } } } } },
  });
}

/** Cancels an order nothing was delivered from yet (status Cancelled, with the reason). */
export async function cancelOrder(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Order not found." };
  const reason = orderReason(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  try {
    const meta = await getRequestMeta();
    const order = await prisma.$transaction(async (tx) => {
      const current = await lockOrder(tx, id);
      if (!current) throw new RuleError("Order not found.");
      if (current.status === "CANCELLED") throw new RuleError("This order is already cancelled.");
      if (current.status !== "PENDING" || current._count.deliveries > 0) {
        throw new RuleError("Part of this order has been delivered, so it can't be cancelled. Use “Close order” for the rest.");
      }
      await tx.shopOrder.update({ where: { id }, data: { status: "CANCELLED", closedAt: new Date(), closedById: user.id, closeReason: reason } });
      await writeAuditLog({ actorId: user.id, action: "order.cancel", entityType: "shop_order", entityId: id, reason, before: { status: current.status }, after: { status: "CANCELLED" }, ...meta }, tx);
      return current;
    });
    revalidateOrders(order.shopId, id);
    return { ok: true, message: `${order.orderNumber} cancelled.` };
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, error: error.message };
    console.error("[orders] cancel failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}

/** Closes a partly delivered order: the rest is not needed (status Delivered, with the reason). */
export async function closeOrder(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Order not found." };
  const reason = orderReason(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  try {
    const meta = await getRequestMeta();
    const order = await prisma.$transaction(async (tx) => {
      const current = await lockOrder(tx, id);
      if (!current) throw new RuleError("Order not found.");
      if (current.status !== "PARTIALLY_DELIVERED") {
        throw new RuleError(current.status === "PENDING" ? "Nothing has been delivered from this order yet: cancel it instead." : "This order is already closed.");
      }
      await tx.shopOrder.update({ where: { id }, data: { status: "DELIVERED", closedAt: new Date(), closedById: user.id, closeReason: reason } });
      await writeAuditLog({ actorId: user.id, action: "order.close", entityType: "shop_order", entityId: id, reason, before: { status: current.status }, after: { status: "DELIVERED" }, ...meta }, tx);
      return current;
    });
    revalidateOrders(order.shopId, id);
    return { ok: true, message: `${order.orderNumber} closed. The rest will not be delivered.` };
  } catch (error) {
    if (error instanceof RuleError) return { ok: false, error: error.message };
    console.error("[orders] close failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
}

/** A shop's orders still to deliver (shown on the delivery form when the shop is chosen). */
export async function fetchShopOpenOrders(shopId: string) {
  await verifySession();
  return listShopOpenOrders(typeof shopId === "string" ? shopId : "");
}
