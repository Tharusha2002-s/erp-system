import "server-only";

import { prisma } from "@/lib/prisma";
import { LOGIN_WINDOW_MS, MAX_FAILURES_PER_EMAIL, MAX_FAILURES_PER_IP } from "./constants";

/**
 * Database-backed login throttling (FR-AUTH-04). Works on serverless hosts
 * because state lives in PostgreSQL, not in process memory.
 *
 * Per email: failures since the later of (window start, last success).
 * Per IP:    failures within the window, regardless of email.
 */
export async function checkLoginAllowed(
  identifier: string,
  ipAddress: string | null,
): Promise<{ allowed: true } | { allowed: false; retryAfterMinutes: number }> {
  const windowStart = new Date(Date.now() - LOGIN_WINDOW_MS);

  const lastSuccess = await prisma.loginAttempt.findFirst({
    where: { identifier, succeeded: true, attemptedAt: { gte: windowStart } },
    orderBy: { attemptedAt: "desc" },
    select: { attemptedAt: true },
  });
  const emailSince = lastSuccess?.attemptedAt ?? windowStart;

  const [emailFailures, ipFailures] = await Promise.all([
    prisma.loginAttempt.findMany({
      where: { identifier, succeeded: false, attemptedAt: { gt: emailSince } },
      orderBy: { attemptedAt: "asc" },
      select: { attemptedAt: true },
    }),
    ipAddress
      ? prisma.loginAttempt.findMany({
          where: { ipAddress, succeeded: false, attemptedAt: { gte: windowStart } },
          orderBy: { attemptedAt: "asc" },
          select: { attemptedAt: true },
        })
      : Promise.resolve([]),
  ]);

  const blockedUntil = (failures: { attemptedAt: Date }[], limit: number) =>
    failures.length >= limit
      ? failures[failures.length - limit].attemptedAt.getTime() + LOGIN_WINDOW_MS
      : 0;

  const until = Math.max(
    blockedUntil(emailFailures, MAX_FAILURES_PER_EMAIL),
    blockedUntil(ipFailures, MAX_FAILURES_PER_IP),
  );
  if (until > Date.now()) {
    return { allowed: false, retryAfterMinutes: Math.max(1, Math.ceil((until - Date.now()) / 60000)) };
  }
  return { allowed: true };
}

export async function recordLoginAttempt(
  identifier: string,
  ipAddress: string | null,
  succeeded: boolean,
): Promise<void> {
  await prisma.loginAttempt.create({
    data: { identifier: identifier.slice(0, 254), ipAddress, succeeded },
  });
}
