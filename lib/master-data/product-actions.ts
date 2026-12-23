"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  type ActionResult,
  type FormState,
  GENERIC_ERROR,
  isForeignKeyViolation,
  isNotFound,
  isUniqueViolation,
} from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { type UploadedImage, deleteImage, uploadProductImage, validateProductImage } from "@/lib/cloudinary";
import { prisma } from "@/lib/prisma";
import { diffRecords } from "./audit-diff";
import { getProductUsage, isProductInUse } from "./products";
import { type ProductField, type ProductInput, fieldErrorsOf, isUuid, productSchema } from "./validation";

export type ProductFormState = FormState<ProductField>;

function revalidateProducts(id?: string) {
  revalidatePath("/products");
  if (id) revalidatePath(`/products/${id}`);
  revalidatePath("/dashboard");
}

/** Shared checks that need the database: category, unit and quantity rules. */
async function checkReferences(input: ProductInput, currentCategoryId: string | null): Promise<ProductFormState["fieldErrors"] | null> {
  const [category, unit] = await Promise.all([
    input.categoryId ? prisma.category.findUnique({ where: { id: input.categoryId }, select: { isActive: true } }) : null,
    prisma.unit.findUnique({ where: { id: input.unitId }, select: { isActive: true, allowsDecimal: true } }),
  ]);
  const errors: NonNullable<ProductFormState["fieldErrors"]> = {};
  if (input.categoryId && (!category || (!category.isActive && input.categoryId !== currentCategoryId))) {
    errors.categoryId = ["Choose an active category."];
  }
  if (!unit || !unit.isActive) errors.unitId = ["Choose an active unit."];
  else if (!unit.allowsDecimal && input.minimumStock.includes(".") && !/\.0+$/.test(input.minimumStock)) {
    errors.minimumStock = ["This unit only allows whole numbers."];
  }
  return Object.keys(errors).length ? errors : null;
}

/** Validates (and, if valid, uploads) an optional new image from the form. */
async function takeImage(formData: FormData): Promise<{ upload: UploadedImage | null } | { error: string }> {
  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0) return { upload: null };
  const checked = await validateProductImage(file);
  if (!checked.ok) return { error: checked.error };
  try {
    return { upload: await uploadProductImage(checked.bytes) };
  } catch (error) {
    console.error("[products] image upload failed", error);
    return { error: "The image could not be uploaded. Check the connection and try again." };
  }
}

function imageColumns(upload: UploadedImage | null) {
  return {
    imageUrl: upload?.url ?? null,
    imagePublicId: upload?.publicId ?? null,
    imageWidth: upload?.width ?? null,
    imageHeight: upload?.height ?? null,
    imageFormat: upload?.format ?? null,
    imageBytes: upload?.bytes ?? null,
    imageUpdatedAt: upload ? new Date() : null,
  };
}

function productColumns(input: ProductInput) {
  return {
    nameEn: input.nameEn,
    nameSi: input.nameSi,
    sku: input.sku,
    description: input.description,
    categoryId: input.categoryId,
    unitId: input.unitId,
    minimumStock: input.minimumStock,
    isActive: input.isActive,
  };
}

// ---------------------------------------------------------------- create ---

export async function createProduct(_prev: ProductFormState, formData: FormData): Promise<ProductFormState> {
  const { user } = await verifySession();
  const parsed = productSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsOf(parsed.error) };
  const input = parsed.data;

  let id: string;
  let upload: UploadedImage | null = null;
  try {
    const referenceErrors = await checkReferences(input, null);
    if (referenceErrors) return { fieldErrors: referenceErrors };
    if (input.sku && (await prisma.product.findUnique({ where: { sku: input.sku }, select: { id: true } }))) {
      return { fieldErrors: { sku: ["Another product already uses this code."] } };
    }

    const image = await takeImage(formData);
    if ("error" in image) return { fieldErrors: { image: [image.error] } };
    upload = image.upload;

    const meta = await getRequestMeta();
    const data = { ...productColumns(input), ...imageColumns(upload) };
    id = await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({ data, select: { id: true } });
      await writeAuditLog(
        {
          actorId: user.id,
          action: "product.create",
          entityType: "product",
          entityId: created.id,
          after: { ...productColumns(input), imagePublicId: upload?.publicId ?? null },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
      return created.id;
    });
  } catch (error) {
    if (upload) await deleteImage(upload.publicId); // don't leave an orphaned image
    if (isUniqueViolation(error, "sku")) return { fieldErrors: { sku: ["Another product already uses this code."] } };
    console.error("[products] create failed", error);
    return { error: GENERIC_ERROR };
  }

  revalidateProducts(id);
  redirect(`/products/${id}?notice=product-created`);
}

// ---------------------------------------------------------------- update ---

export async function updateProduct(id: string, _prev: ProductFormState, formData: FormData): Promise<ProductFormState> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { error: "Product not found." };
  const parsed = productSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrorsOf(parsed.error) };
  const input = parsed.data;

  let upload: UploadedImage | null = null;
  let obsoleteImage: string | null = null;
  try {
    const existing = await prisma.product.findUnique({ where: { id } });
    if (!existing) return { error: "This product no longer exists." };

    const referenceErrors = await checkReferences(input, existing.categoryId);
    if (referenceErrors) return { fieldErrors: referenceErrors };

    // Quantities already recorded are in the current unit; changing it would
    // silently change their meaning.
    if (input.unitId !== existing.unitId && isProductInUse(await getProductUsage(id))) {
      return { fieldErrors: { unitId: ["The unit can't change after the product has stock or transactions."] } };
    }
    if (input.sku && input.sku !== existing.sku) {
      const clash = await prisma.product.findUnique({ where: { sku: input.sku }, select: { id: true } });
      if (clash && clash.id !== id) return { fieldErrors: { sku: ["Another product already uses this code."] } };
    }

    const image = await takeImage(formData);
    if ("error" in image) return { fieldErrors: { image: [image.error] } };
    upload = image.upload;

    let imageData = {};
    if (upload) {
      imageData = imageColumns(upload);
      obsoleteImage = existing.imagePublicId;
    } else if (input.removeImage && existing.imagePublicId) {
      imageData = imageColumns(null);
      obsoleteImage = existing.imagePublicId;
    }

    const columns = productColumns(input);
    const diff = diffRecords(
      { ...existing, minimumStock: existing.minimumStock.toString() },
      { ...columns, imagePublicId: upload ? upload.publicId : obsoleteImage ? null : existing.imagePublicId },
    );
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { id }, data: { ...columns, ...imageData } });
      if (diff.changed) {
        await writeAuditLog(
          {
            actorId: user.id,
            action: "product.update",
            entityType: "product",
            entityId: id,
            before: diff.before as never,
            after: diff.after as never,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );
      }
    });
  } catch (error) {
    if (upload) await deleteImage(upload.publicId);
    if (isUniqueViolation(error, "sku")) return { fieldErrors: { sku: ["Another product already uses this code."] } };
    if (isNotFound(error)) return { error: "This product no longer exists." };
    console.error("[products] update failed", error);
    return { error: GENERIC_ERROR };
  }

  // Only now that the database no longer references it (FR-PROD-13).
  if (obsoleteImage) await deleteImage(obsoleteImage);

  revalidateProducts(id);
  redirect(`/products/${id}?notice=product-updated`);
}

// --------------------------------------------------------- status/delete ---

export async function setProductActive(id: string, isActive: boolean): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Product not found." };
  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      const before = await tx.product.update({ where: { id }, data: { isActive }, select: { isActive: true } });
      await writeAuditLog(
        {
          actorId: user.id,
          action: isActive ? "product.activate" : "product.deactivate",
          entityType: "product",
          entityId: id,
          after: { isActive: before.isActive },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
  } catch (error) {
    if (isNotFound(error)) return { ok: false, error: "This product no longer exists." };
    console.error("[products] status change failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  revalidateProducts(id);
  return { ok: true, message: isActive ? "Product activated." : "Product deactivated." };
}

/** Hard delete only for products never used in any transaction. */
export async function deleteProduct(id: string): Promise<ActionResult> {
  const { user } = await verifySession();
  if (!isUuid(id)) return { ok: false, error: "Product not found." };
  let imagePublicId: string | null = null;
  try {
    const product = await prisma.product.findUnique({ where: { id }, select: { nameEn: true, sku: true, imagePublicId: true } });
    if (!product) return { ok: false, error: "This product no longer exists." };
    if (isProductInUse(await getProductUsage(id))) {
      return { ok: false, error: "This product is used in purchases, stock or deliveries, so it can't be deleted. Deactivate it instead." };
    }
    imagePublicId = product.imagePublicId;
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      await tx.product.delete({ where: { id } });
      await writeAuditLog(
        {
          actorId: user.id,
          action: "product.delete",
          entityType: "product",
          entityId: id,
          before: { nameEn: product.nameEn, sku: product.sku, imagePublicId: product.imagePublicId },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      return { ok: false, error: "This product is used in transactions, so it can't be deleted. Deactivate it instead." };
    }
    console.error("[products] delete failed", error);
    return { ok: false, error: GENERIC_ERROR };
  }
  if (imagePublicId) await deleteImage(imagePublicId);
  revalidateProducts();
  redirect("/products?notice=product-deleted");
}
