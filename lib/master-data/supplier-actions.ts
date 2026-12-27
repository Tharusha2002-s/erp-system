"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type ActionResult, type FormState, GENERIC_ERROR, isForeignKeyViolation, isNotFound, isUniqueViolation } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { getBusinessContext } from "@/lib/business-context";
import { postSupplierOpening } from "@/lib/finance/opening";
import { validateOpeningBalance } from "@/lib/finance/validation";
import { prisma } from "@/lib/prisma";
import { calendarDateIn } from "@/lib/time";
import { diffRecords } from "./audit-diff";
import { type SupplierInput, fieldErrorsOf, isUuid, supplierSchema } from "./validation";

export type SupplierFormState = FormState<keyof SupplierInput | "openingBalance" | "openingNote">;

function revalidateSuppliers(id?: string) {
  revalidatePath("/suppliers");
  if (id) revalidatePath(`/suppliers/${id}`);
  revalidatePath("/dashboard");
}

/** A supplier saved with an opening balance by this form submission already (retry / double click). */
async function supplierSavedBy(requestId: string) {
  if (!isUuid(requestId)) return null;
  const saved = await prisma.supplierOpeningBalance.findUnique({ where: { requestId }, select: { supplierId: true } });
  return saved?.supplierId ?? null;
}

/**
 * Creates a supplier and, when one is entered, its opening outstanding
 * balance (T124): what was already owed to it before the ERP. Both in ONE
 * transaction, so a supplier is never saved without it, or twice.
 */
export async function createSupplier(_prev: SupplierFormState, formData: FormData): Promise<SupplierFormState> {
  const { user } = await verifySession();
  const requestId = String(formData.get("requestId") ?? "");
  const already = await supplierSavedBy(requestId);
  if (already) redirect(`/suppliers/${already}?notice=supplier-created`);
  const parsed = supplierSchema.safeParse(Object.fromEntries(formData));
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
      const created = await tx.supplier.create({ data: parsed.data, select: { id: true } });
      await writeAuditLog(
        { actorId: user.id, action: "supplier.create", entityType: "supplier", entityId: created.id, after: { ...parsed.data, openingBalance: o.amount ?? "0.00" }, ...meta },
        tx,
      );
      if (o.amount) {
        await postSupplierOpening(tx, { id: created.id, name: parsed.data.name }, { amount: o.amount, note: o.note, requestId: o.requestId, day: calendarDateIn(timezone), userId: user.id, meta });
      }
      return created.id;
    });
  } catch (error) {
    if (isUniqueViolation(error, "request_id")) {
      const saved = await supplierSavedBy(requestId);
      if (saved) redirect(`/suppliers/${saved}?notice=supplier-created`);
    }
    console.error("[suppliers] create failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateSuppliers(id);
  revalidatePath("/(app)/payments", "layout");
  redirect(`/suppliers/${id}?notice=supplier-created`);
}

export async function updateSupplier(id: string, _prev: SupplierFormState, formData: FormData): Promise<SupplierFormState> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { error: "Supplier not found." };
  const parsed = supplierSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsOf(parsed.error) };

  try {
    const meta = await getRequestMeta();
    const done = await prisma.$transaction(async (tx) => {
      const existing = await tx.supplier.findUnique({ where: { id } });
      if (!existing) return false;
      await tx.supplier.update({ where: { id }, data: parsed.data });
      const diff = diffRecords(existing, parsed.data);
      if (diff.changed) {
        await writeAuditLog(
          { actorId: user.id, action: "supplier.update", entityType: "supplier", entityId: id, before: diff.before as never, after: diff.after as never, ...meta },
          tx,
        );
      }
      return true;
    });
    if (!done) return { error: "This supplier no longer exists." };
  } catch (error) {
    console.error("[suppliers] update failed", error);
    return { error: GENERIC_ERROR };
  }
  revalidateSuppliers(id);
  redirect(`/suppliers/${id}?notice=supplier-updated`);
}

export async function setSupplierActive(id: string, isActive: boolean): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Supplier not found." };
  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.supplier.update({ where: { id }, data: { isActive } });
      await writeAuditLog(
        { actorId: user.id, action: isActive ? "supplier.activate" : "supplier.deactivate", entityType: "supplier", entityId: id, after: { isActive }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (isNotFound(error)) return { ok: false, error: "This supplier no longer exists." };
    console.error("[suppliers] status change failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateSuppliers(id);
  return { ok: true, message: isActive ? "Supplier activated." : "Supplier deactivated." };
}

/** FR-SUP-04: never hard-delete a supplier linked to transactions. */
export async function deleteSupplier(id: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Supplier not found." };
  const IN_USE = "This supplier has purchase or balance history (such as an opening balance), so it can't be deleted. Deactivate it instead.";
  try {
    const supplier = await prisma.supplier.findUnique({
      where: { id },
      select: { name: true, _count: { select: { purchases: true, grns: true, supplierPayments: true, stockBatches: true, openingBalances: true } } },
    });
    if (!supplier) return { ok: false, error: "This supplier no longer exists." };
    if (Object.values(supplier._count).some((count) => count > 0)) return { ok: false, error: IN_USE };
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.supplier.delete({ where: { id } });
      await writeAuditLog(
        { actorId: user.id, action: "supplier.delete", entityType: "supplier", entityId: id, before: { name: supplier.name }, ...meta },
        tx,
      );
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) return { ok: false, error: IN_USE };
    console.error("[suppliers] delete failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateSuppliers();
  redirect("/suppliers?notice=supplier-deleted");
}
