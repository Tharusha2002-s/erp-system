"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { LOGIN_PATH, safeRedirectPath } from "./constants";
import { verifySession } from "./dal";
import { hashPassword, verifyAgainstDummyHash, verifyPassword } from "./password";
import { checkLoginAllowed, recordLoginAttempt } from "./rate-limit";
import { getRequestMeta } from "./request-meta";
import { createSession, destroyCurrentSession, pruneOldSessions } from "./session";
import { changePasswordSchema, type FieldErrors, loginSchema } from "./validation";

const GENERIC_ERROR = "Something went wrong. Please try again.";

// ---------------------------------------------------------------- login ---

export type LoginState = {
  error?: string;
  fieldErrors?: FieldErrors<"email" | "password">;
  email?: string;
};

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  const typedEmail = String(formData.get("email") ?? "").slice(0, 254);
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors, email: typedEmail };
  }
  const { email, password } = parsed.data;
  const nextPath = safeRedirectPath(formData.get("next"));

  try {
    const meta = await getRequestMeta();

    const limit = await checkLoginAllowed(email, meta.ipAddress);
    if (!limit.allowed) {
      return {
        error: `Too many failed attempts. Try again in ${limit.retryAfterMinutes} minute${limit.retryAfterMinutes === 1 ? "" : "s"}.`,
        email: typedEmail,
      };
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordHash: true, isActive: true },
    });

    let valid = false;
    if (user) {
      valid = await verifyPassword(user.passwordHash, password);
    } else {
      await verifyAgainstDummyHash(password);
    }

    if (!user || !valid || !user.isActive) {
      await recordLoginAttempt(email, meta.ipAddress, false);
      // Same message for unknown email, wrong password and disabled account.
      return { error: "Invalid email or password.", email: typedEmail };
    }

    await recordLoginAttempt(email, meta.ipAddress, true);
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await createSession(user.id, meta);
    await writeAuditLog({
      actorId: user.id,
      action: "auth.login",
      entityType: "user",
      entityId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    await pruneOldSessions().catch((error) => {
      // Housekeeping only: log it, but don't fail a valid login over it.
      console.error("[auth] pruning old sessions failed", error);
    });
  } catch (error) {
    console.error("[auth] login failed", error);
    return { error: GENERIC_ERROR, email: typedEmail };
  }

  redirect(nextPath);
}

// --------------------------------------------------------------- logout ---

export async function logout(): Promise<void> {
  try {
    const meta = await getRequestMeta();
    const ended = await destroyCurrentSession();
    if (ended) {
      await writeAuditLog({
        actorId: ended.userId,
        action: "auth.logout",
        entityType: "user",
        entityId: ended.userId,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }
  } catch (error) {
    // The cookie is already cleared at this point; record why the server-side
    // revoke failed instead of hiding it.
    console.error("[auth] logout failed", error);
  }
  redirect(LOGIN_PATH);
}

// ------------------------------------------------------ change password ---

export type ChangePasswordState = {
  error?: string;
  success?: string;
  fieldErrors?: FieldErrors<"currentPassword" | "newPassword" | "confirmPassword">;
};

export async function changePassword(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const { sessionId, user } = await verifySession();

  const parsed = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors };
  }

  try {
    const meta = await getRequestMeta();
    const record = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { passwordHash: true },
    });
    if (!(await verifyPassword(record.passwordHash, parsed.data.currentPassword))) {
      return { fieldErrors: { currentPassword: ["Current password is incorrect."] } };
    }

    const newHash = await hashPassword(parsed.data.newPassword);
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash, passwordChangedAt: now },
      });
      // Sign out every other device; keep the current session.
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null, id: { not: sessionId } },
        data: { revokedAt: now },
      });
      await writeAuditLog(
        {
          actorId: user.id,
          action: "auth.password_change",
          entityType: "user",
          entityId: user.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
  } catch (error) {
    console.error("[auth] password change failed", error);
    return { error: GENERIC_ERROR };
  }

  return { success: "Password changed. Other devices have been signed out." };
}
