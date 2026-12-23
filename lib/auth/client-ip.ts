/**
 * The client address as the nearest proxy saw it: the LAST entry of
 * X-Forwarded-For. Every proxy appends the address it received the request
 * from, so earlier entries can be typed in by the client (to dodge the
 * per-IP login limit) but the last one can't. Hosts that replace the header
 * with the real client (e.g. Vercel) send a single entry, so it is the same.
 * Falls back to X-Real-IP.
 */
export function clientIpFrom(forwardedFor: string | null, realIp: string | null): string | null {
  const entries = (forwardedFor ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const ip = entries.at(-1) || realIp?.trim() || "";
  return ip.slice(0, 64) || null;
}
