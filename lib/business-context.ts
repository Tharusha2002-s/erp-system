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
