import "server-only";

import { headers } from "next/headers";
import { clientIpFrom } from "./client-ip";

/** Client IP (see client-ip.ts) and user agent for rate limiting and audit records. */
export async function getRequestMeta(): Promise<{ ipAddress: string | null; userAgent: string | null }> {
  const h = await headers();
  return { ipAddress: clientIpFrom(h.get("x-forwarded-for"), h.get("x-real-ip")), userAgent: h.get("user-agent") };
}
