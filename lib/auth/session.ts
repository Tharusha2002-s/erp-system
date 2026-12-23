import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, SESSION_COOKIE_SECURE, SESSION_TTL_MS } from "./constants";

/**
 * Database sessions. The browser holds a random 256-bit token in an
 * httpOnly cookie; the database stores only its SHA-256 hash, so a database
 * leak doesn't hand out usable session cookies.
 */

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function readSessionToken(): Promise<string | undefined> {
  const value = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  // Reject anything that isn't the shape we issue before touching the DB.
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

export async function createSession(
  userId: string,
  meta: { ipAddress?: string | null; userAgent?: string | null },
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await prisma.session.create({
    data: {
      userId,
      tokenHash: hashSessionToken(token),
      expiresAt,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent?.slice(0, 512) ?? null,
    },
  });

  (await cookies()).set(SESSION_COOKIE_NAME, token, { ...COOKIE_ATTRIBUTES, expires: expiresAt });
}

const COOKIE_ATTRIBUTES = {
  httpOnly: true,
  secure: SESSION_COOKIE_SECURE,
  sameSite: "lax",
  path: "/",
} as const;

/** Revokes the current session (if any) and clears the cookie. */
export async function destroyCurrentSession(): Promise<{ userId: string } | null> {
  const token = await readSessionToken();
  // Expire the cookie with the SAME attributes it was set with. A bare
  // `cookies().delete(name)` omits `Secure`, and browsers ignore a
  // `__Host-` cookie without `Secure`, so the cookie would survive logout.
  (await cookies()).set(SESSION_COOKIE_NAME, "", { ...COOKIE_ATTRIBUTES, maxAge: 0 });
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    select: { id: true, userId: true, revokedAt: true },
  });
  if (!session) return null;
  if (!session.revokedAt) {
    await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
  }
  return { userId: session.userId };
}

/** Housekeeping: drop sessions that ended more than 30 days ago. */
export async function pruneOldSessions(): Promise<void> {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  await prisma.session.deleteMany({
    where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
  });
}
