import "server-only";

import { cache } from "react";
import { prisma } from "@/lib/prisma";

export type BusinessContext = {
  businessName: string | null;
  currency: string;
  timezone: string;
};

/**
 * Business-wide display settings. Falls back to the SRS defaults (LKR,
 * Asia/Colombo) until the owner fills in Settings. Deduped per request.
 */
export const getBusinessContext = cache(async (): Promise<BusinessContext> => {
  const settings = await prisma.businessSettings.findUnique({
    where: { id: 1 },
    select: { businessName: true, currencyCode: true, timezone: true },
  });
  return {
    businessName: settings?.businessName ?? null,
    currency: settings?.currencyCode ?? "LKR",
    timezone: settings?.timezone ?? "Asia/Colombo",
  };
});

export type Letterhead = {
  name: string;
  addressLine: string | null;
  phone: string | null;
  email: string | null;
  registrationNo: string | null;
  logoUrl: string | null;
};

/** The business details printed at the top of A4 reports and documents. */
export const getLetterhead = cache(async (): Promise<Letterhead> => {
  const s = await prisma.businessSettings.findUnique({
    where: { id: 1 },
    select: { businessName: true, addressLine: true, phone: true, email: true, registrationNo: true, logoUrl: true },
  });
  return {
    name: s?.businessName ?? "Retail Distribution",
    addressLine: s?.addressLine ?? null,
    phone: s?.phone ?? null,
    email: s?.email ?? null,
    registrationNo: s?.registrationNo ?? null,
    logoUrl: s?.logoUrl ?? null,
  };
});
