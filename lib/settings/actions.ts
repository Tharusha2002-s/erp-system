"use server";

import { revalidatePath } from "next/cache";
import { type FormState, GENERIC_ERROR } from "@/lib/action-result";
import { writeAuditLog } from "@/lib/audit";
import { type UploadedImage, deleteImage, uploadBusinessLogo, validateProductImage } from "@/lib/cloudinary";
import { verifySession } from "@/lib/auth/dal";
import { getRequestMeta } from "@/lib/auth/request-meta";
import { prisma } from "@/lib/prisma";

export type ProfileFormState = FormState<string>;

// Line breaks from text areas (address, footer note) are kept, as "\n".
const text = (formData: FormData, key: string) =>
  String(formData.get(key) ?? "")
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .trim();

/**
 * Business profile printed on invoices and receipts (SRS 6 "Business
 * Settings"): name, contact details, logo, footer note, who signs, receipt
 * width. Validated on the server; one settings row (id 1); audited. The logo
 * goes to Cloudinary (server-side); the replaced logo is deleted only after
 * the database no longer points at it.
 */
export async function saveBusinessProfile(_prev: ProfileFormState, formData: FormData): Promise<ProfileFormState> {
  const { user } = await verifySession();
  const errors: Record<string, string[]> = {};
  const fail = (key: string, message: string) => (errors[key] ??= []).push(message);
  const field = (key: string, label: string, max: number, required = false) => {
    const value = text(formData, key);
    if (required && value.length === 0) fail(key, `Enter the ${label}.`);
    if (value.length > max) fail(key, `Use ${max} characters or fewer.`);
    return value || null;
  };
  const businessName = field("businessName", "business name", 120, true);
  const addressLine = field("addressLine", "address", 300);
  const phone = field("phone", "phone", 50);
  const email = field("email", "email", 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("email", "Enter a valid email address.");
  const registrationNo = field("registrationNo", "registration number", 60);
  const invoiceFooterNote = field("invoiceFooterNote", "footer note", 200);
  const signatoryName = field("signatoryName", "name", 100);
  const signatoryTitle = field("signatoryTitle", "title", 100);
  const paper = Number(text(formData, "receiptPaperMm"));
  if (paper !== 58 && paper !== 80) fail("receiptPaperMm", "Choose 58 mm or 80 mm paper.");
  const showShopProfitOnInvoice = formData.get("showShopProfitOnInvoice") === "on";
  const removeLogo = formData.get("removeImage") === "on";
  const file = formData.get("image");
  const newLogo = file instanceof File && file.size > 0 ? await validateProductImage(file) : null;
  if (newLogo && !newLogo.ok) fail("image", newLogo.error);
  if (Object.keys(errors).length > 0) return { fieldErrors: errors };

  let upload: UploadedImage | null = null;
  if (newLogo?.ok) {
    try {
      upload = await uploadBusinessLogo(newLogo.bytes);
    } catch (error) {
      console.error("[settings] logo upload failed", error);
      return { fieldErrors: { image: ["The logo could not be uploaded. Check the connection and try again."] } };
    }
  }

  const data = { businessName: businessName!, addressLine, phone, email, registrationNo, invoiceFooterNote, signatoryName, signatoryTitle, receiptPaperMm: paper, showShopProfitOnInvoice };
  let obsoleteLogo: string | null = null;
  try {
    const meta = await getRequestMeta();
    await prisma.$transaction(async (tx) => {
      const before = await tx.businessSettings.findUnique({ where: { id: 1 } });
      const logo = upload ? { logoUrl: upload.url, logoPublicId: upload.publicId } : removeLogo ? { logoUrl: null, logoPublicId: null } : {};
      await tx.businessSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data, ...logo }, update: { ...data, ...logo } });
      if ((upload || removeLogo) && before?.logoPublicId) obsoleteLogo = before.logoPublicId;
      const logoAfter = "logoPublicId" in logo ? { logoPublicId: logo.logoPublicId } : {};
      await writeAuditLog({ actorId: user.id, action: "settings.business_profile", entityType: "business_settings", entityId: "1", before: before ? JSON.parse(JSON.stringify(before)) : undefined, after: { ...data, ...logoAfter }, ...meta }, tx);
    });
  } catch (error) {
    console.error("[settings] save failed", error);
    if (upload) await deleteImage(upload.publicId); // don't leave an orphaned logo
    return { error: GENERIC_ERROR };
  }
  if (obsoleteLogo) await deleteImage(obsoleteLogo);
  revalidatePath("/", "layout");
  return { ok: true, message: "Business profile saved. Invoices, receipts and reports now print these details." };
}
