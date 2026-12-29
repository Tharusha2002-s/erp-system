"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, type FormState, GENERIC_ERROR, isForeignKeyViolation, isNotFound, isUniqueViolation } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { getBusinessContext } from "@/lib/business-context";
import { postShopOpening } from "@/lib/finance/opening";
import { validateOpeningBalance } from "@/lib/finance/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn } from "@/lib/time";
import { diffRecords } from "./audit-diff";
import { type ShopInput, fieldErrorsOf, isUuid, shopSchema } from "./validation";

export type ShopFormState = FormState<keyof ShopInput | "openingBalance" | "openingNote">;

function revalidateShops(id?: string) {
  revalidatePath("/shops");
  if (id) revalidatePath(`/shops/${id}`);
  revalidatePath("/dashboard");
}

/** A shop saved with an opening balance by this form submission already (retry / double click). */
async function shopSavedBy(requestId: string) {
  if (!isUuid(requestId)) return null;
  const saved = await prisma.shopBalanceAdjustment.findUnique({ where: { requestId }, select: { shopId: true } });
  return saved?.shopId ?? null;
}

/**
 * Creates a shop and, when one is entered, its opening outstanding balance
 * (T124): what the shop already owed before the ERP. Both in ONE transaction,
 * so a shop is never saved without the balance typed for it, or twice.
 */
export async function createShop(_prev: ShopFormState, formData: FormData): Promise<ShopFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  const afterSave = (shopId: string): never => {
    // Created from the delivery form: carry on with the delivery for this shop.
    if (formData.get("then") === "order" || formData.get("then") === "delivery") redirect(`/orders/new?shop=${shopId}&notice=shop-created`);
    redirect(`/shops/${shopId}?notice=shop-created`);
  };
  const already = await shopSavedBy(requestId);
  if (already) afterSave(already);
  const parsed = shopSchema.safeParse(Object.fromEntries(formData));
  const opening = validateOpeningBalance(formData, { required: false });
  if (!parsed.success || !opening.ok) {
    return { fieldErrors: { ...(parsed.success ? {} : fieldErrorsOf(parsed.error)), ...(opening.ok ? {} : opening.errors) } };
  }
  const o = opening.value;

  let id: string;
  try {
    const meta = await getRequestMeta();
    const { timezone } = await getBusinessContext();
    id = await prisma.$transaction(async (tx) => {
      const created = await tx.shop.create({ data: parsed.data, select: { id: true } });
      await writeAuditLog(
        { actorId: user.id, action: "shop.create", entityType: "shop", entityId: created.id, after: { ...parsed.data, openingBalance: o.amount ?? "0.00" }, ...meta },
        tx,
      );
      if (o.amount) {
        await postShopOpening(tx, { id: created.id, name: parsed.data.name }, { amount: o.amount, note: o.note, requestId: o.requestId, day: calendarDateIn(timezone), userId: user.id, meta });
      }
      return created.id;
    });
  } catch (error) {
    if (isUniqueViolation(error, "request_id")) {
      const saved = await shopSavedBy(requestId);
      if (saved) afterSave(saved);
    }
    console.error("[shops] create failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateShops(id);
  revalidatePath("/(app)/payments", "layout");
  return afterSave(id);
}

export async function updateShop(id: string, _prev: ShopFormState, formData: FormData): Promise<ShopFormState> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { error: "Shop not found." };
  const parsed = shopSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsOf(parsed.error) };

  try {
    const meta = await getRequestMeta();
    const done = await prisma.$transaction(async (tx) => {
      const existing = await tx.shop.findUnique({ where: { id } });
      if (!existing) return false;
      await tx.shop.update({ where: { id }, data: parsed.data });
      const diff = diffRecords(existing, parsed.data);
      if (diff.changed) {
        await writeAuditLog(
          { actorId: user.id, action: "shop.update", entityType: "shop", entityId: id, before: diff.before as never, after: diff.after as never, ...meta },
          tx,
        );
      }
      return true;
    });
    if (!done) return { error: "This shop no longer exists." };
  } catch (error) {
    console.error("[shops] update failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateShops(id);
  redirect(`/shops/${id}?notice=shop-updated`);
}

export async function setShopActive(id: string, isActive: boolean): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Shop not found." };
  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.shop.update({ where: { id }, data: { isActive } });
      await writeAuditLog(
        { actorId: user.id, action: isActive ? "shop.activate" : "shop.deactivate", entityType: "shop", entityId: id, after: { isActive }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (isNotFound(error)) return { ok: false, error: "This shop no longer exists." };
    console.error("[shops] status change failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateShops(id);
  return { ok: true, message: isActive ? "Shop activated." : "Shop deactivated." };
}

/** Shops with deliveries or payments keep their history; deactivate instead. */
export async function deleteShop(id: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Shop not found." };
  const IN_USE = "This shop has deliveries, payments or balance records (such as an opening balance), so it can't be deleted. Deactivate it instead.";
  try {
    const shop = await prisma.shop.findUnique({
      where: { id },
      select: { name: true, _count: { select: { deliveries: true, customerPayments: true, balanceAdjustments: true } } },
    });
    if (!shop) return { ok: false, error: "This shop no longer exists." };
    if (shop._count.deliveries > 0 || shop._count.customerPayments > 0 || shop._count.balanceAdjustments > 0) return { ok: false, error: IN_USE };
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.shop.delete({ where: { id } });
      await writeAuditLog(
        { actorId: user.id, action: "shop.delete", entityType: "shop", entityId: id, before: { name: shop.name }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) return { ok: false, error: IN_USE };
    console.error("[shops] delete failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateShops();
  redirect("/shops?notice=shop-deleted");
}
