"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, GENERIC_ERROR, isUniqueViolation } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { getBusinessContext } from "@/lib/business-context";
import { isUuid } from "@/lib/master-data/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn } from "@/lib/time";
import { postShopOpening, postSupplierOpening } from "./opening";
import { FinanceRuleError, lockShop, lockSupplier } from "./posting";
import type { FinanceFormState } from "./shop-actions";
import { reasonOf, validateOpeningBalance } from "./validation";

/**
 * Opening balances added after the shop / supplier was created (T124): for
 * shops and suppliers entered before this feature, or after a wrong opening
 * balance was reversed / voided. The create forms post theirs in the same
 * transaction as the new record (lib/master-data/*-actions.ts).
 */

function revalidateOpening(kind: "shop" | "supplier", id: string) {
  revalidatePath("/(app)/payments", "layout");
  revalidatePath(kind === "shop" ? "/shops" : "/suppliers");
  revalidatePath(`/${kind === "shop" ? "shops" : "suppliers"}/${id}`);
  revalidatePath("/purchases");
  revalidatePath("/reports");
  revalidatePath("/dashboard");
}

/** Where a saved (or already saved) opening balance's request id leads. */
async function savedShopOpening(requestId: string) {
  if (!isUuid(requestId)) return null;
  return prisma.shopBalanceAdjustment.findUnique({ where: { requestId }, select: { shopId: true } });
}
async function savedSupplierOpening(requestId: string) {
  if (!isUuid(requestId)) return null;
  return prisma.supplierOpeningBalance.findUnique({ where: { requestId }, select: { supplierId: true } });
}

export async function addShopOpeningBalance(shopId: string, _prev: FinanceFormState, formData: FormData): Promise<FinanceFormState> {
  const { user } = await verifySession();
  if (!isUuid(shopId)) return { error: "Shop not found." };
  const requestId = String(formData.get("requestId") ?? "");
  const done = await savedShopOpening(requestId);
  if (done) redirect(`/shops/${done.shopId}?notice=opening-balance-saved`);
  const parsed = validateOpeningBalance(formData, { required: true });
  if (!parsed.ok) return { fieldErrors: parsed.errors };
  const o = parsed.value;
  try {
    const { timezone } = await getBusinessContext();
    const meta = await getRequestMeta();
    await prisma.$transaction(
      async (tx) => {
        const shop = await lockShop(tx, shopId);
        if (!shop) throw new FinanceRuleError("This shop no longer exists.");
        if (await tx.shopBalanceAdjustment.findUnique({ where: { requestId: o.requestId }, select: { id: true } })) return;
        await postShopOpening(tx, shop, { amount: o.amount!, note: o.note, requestId: o.requestId, day: calendarDateIn(timezone), userId: user.id, meta });
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FinanceRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const saved = await savedShopOpening(requestId);
      if (saved) redirect(`/shops/${saved.shopId}?notice=opening-balance-saved`);
    }
    console.error("[opening] shop opening balance failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateOpening("shop", shopId);
  redirect(`/shops/${shopId}?notice=opening-balance-saved`);
}

export async function addSupplierOpeningBalance(supplierId: string, _prev: FinanceFormState, formData: FormData): Promise<FinanceFormState> {
  const { user } = await verifySession();
  if (!isUuid(supplierId)) return { error: "Supplier not found." };
  const requestId = String(formData.get("requestId") ?? "");
  const done = await savedSupplierOpening(requestId);
  if (done) redirect(`/suppliers/${done.supplierId}?notice=opening-balance-saved`);
  const parsed = validateOpeningBalance(formData, { required: true });
  if (!parsed.ok) return { fieldErrors: parsed.errors };
  const o = parsed.value;
  try {
    const { timezone } = await getBusinessContext();
    const meta = await getRequestMeta();
    await prisma.$transaction(
      async (tx) => {
        const supplier = await lockSupplier(tx, supplierId);
        if (!supplier) throw new FinanceRuleError("This supplier no longer exists.");
        if (await tx.supplierOpeningBalance.findUnique({ where: { requestId: o.requestId }, select: { id: true } })) return;
        await postSupplierOpening(tx, supplier, { amount: o.amount!, note: o.note, requestId: o.requestId, day: calendarDateIn(timezone), userId: user.id, meta });
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FinanceRuleError) return { error: error.message };
    if (isUniqueViolation(error, "request_id")) {
      const saved = await savedSupplierOpening(requestId);
      if (saved) redirect(`/suppliers/${saved.supplierId}?notice=opening-balance-saved`);
    }
    console.error("[opening] supplier opening balance failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateOpening("supplier", supplierId);
  redirect(`/suppliers/${supplierId}?notice=opening-balance-saved`);
}

/**
 * Voids a supplier's opening balance entered by mistake (never deleted; it
 * stays on record as VOIDED with the reason). Only while nothing has been
 * paid against it: payments are voided first, so no payment is lost.
 */
export async function voidSupplierOpeningBalance(id: string, reasonInput: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Opening balance not found." };
  const reason = reasonOf(reasonInput);
  if (!reason) return { ok: false, error: "Enter a reason (3 to 500 characters)." };
  let supplierId: string;
  let number: string;
  try {
    const meta = await getRequestMeta();
    const head = await prisma.supplierOpeningBalance.findUnique({ where: { id }, select: { supplierId: true } });
    if (!head) return { ok: false, error: "Opening balance not found." };
    supplierId = head.supplierId;
    number = await prisma.$transaction(
      async (tx) => {
        await lockSupplier(tx, head.supplierId);
        const o = await tx.supplierOpeningBalance.findUniqueOrThrow({ where: { id }, select: { balanceNumber: true, status: true, amount: true, paidAmount: true } });
        if (o.status === "VOIDED") throw new FinanceRuleError("This opening balance has already been voided.");
        if (o.paidAmount.greaterThan(0)) throw new FinanceRuleError("Payments have been made against this opening balance. Void those payments first.");
        await tx.supplierOpeningBalance.update({ where: { id }, data: { status: "VOIDED", voidedAt: new Date(), voidedById: user.id, voidReason: reason } });
        await writeAuditLog(
          { actorId: user.id, action: "supplier.opening_balance.void", entityType: "supplier_opening_balance", entityId: id, reason, after: { status: "VOIDED", amount: o.amount.toFixed(2) }, ...meta },
          tx,
        );
        return o.balanceNumber;
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof FinanceRuleError) return { ok: false, error: error.message };
    console.error("[opening] supplier opening balance void failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateOpening("supplier", supplierId);
  return { ok: true, message: `Opening balance ${number} voided: it is no longer counted as owed to the supplier.` };
}
