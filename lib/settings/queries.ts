import "server-only";

import { verifySession } from "@/lib/auth/dal";
import { prisma } from "@/lib/prisma";

export async function getBusinessProfile() {
  await verifySession();
  const s = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  return {
    exists: Boolean(s),
    businessName: s?.businessName ?? "",
    addressLine: s?.addressLine ?? "",
    phone: s?.phone ?? "",
    email: s?.email ?? "",
    registrationNo: s?.registrationNo ?? "",
    logoUrl: s?.logoUrl ?? null,
    invoiceFooterNote: s?.invoiceFooterNote ?? "",
    signatoryName: s?.signatoryName ?? "",
    signatoryTitle: s?.signatoryTitle ?? "",
    receiptPaperMm: s?.receiptPaperMm ?? 80,
    showShopProfitOnInvoice: s?.showShopProfitOnInvoice ?? true,
  };
}
