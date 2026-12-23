import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { LOGIN_PATH, SESSION_TOUCH_INTERVAL_MS } from "./constants";
import { hashSessionToken, readSessionToken } from "./session";

/**
 * Data Access Layer for authentication. Every protected page, Server Action
 * and Route Handler must call `verifySession()` (or `getCurrentUser()`):
 * the proxy only performs an optimistic cookie check.
 */

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
};

export type VerifiedSession = {
  sessionId: string;
  user: CurrentUser;
};

/** Returns the valid session, or null. Never redirects. Deduped per request. */
export const getOptionalSession = cache(async (): Promise<VerifiedSession | null> => {
  const token = await readSessionToken();
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      lastUsedAt: true,
      user: { select: { id: true, name: true, email: true, isActive: true } },
    },
  });

  const now = Date.now();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= now || !session.user.isActive) {
    return null;
  }

  if (now - session.lastUsedAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
    await prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: new Date(now) } });
  }

  const { id, name, email } = session.user;
  return { sessionId: session.id, user: { id, name, email } };
});

/** Returns the valid session or redirects to the login page. */
export const verifySession = cache(async (): Promise<VerifiedSession> => {
  const session = await getOptionalSession();
  if (!session) redirect(LOGIN_PATH);
  return session;
});

/** Narrow user DTO for UI (no hashes, tokens or session internals). */
export async function getCurrentUser(): Promise<CurrentUser> {
  return (await verifySession()).user;
}
