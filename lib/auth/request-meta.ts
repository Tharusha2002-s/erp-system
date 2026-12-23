import "server-only";

import { headers } from "next/headers";

/**
 * Client IP and user agent for rate limiting and audit records.
 * x-forwarded-for is set by the hosting proxy; the first entry is the client.
 */
export async function getRequestMeta(): Promise<{ ipAddress: string | null; userAgent: string | null }> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ipAddress = (forwarded || h.get("x-real-ip") || "").slice(0, 64) || null;
  return { ipAddress, userAgent: h.get("user-agent") };
}
