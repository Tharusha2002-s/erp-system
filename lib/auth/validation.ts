import { z } from "zod";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./password";

export const emailSchema = z
  .string({ error: "Email is required." })
  .trim()
  .min(1, { error: "Email is required." })
  .max(254, { error: "Email is too long." })
  .pipe(z.email({ error: "Enter a valid email address." }))
  .transform((value) => value.toLowerCase());

export const loginSchema = z.object({
  email: emailSchema,
  // Login never enforces the strength policy; it only bounds the input size.
  password: z
    .string({ error: "Password is required." })
    .min(1, { error: "Password is required." })
    .max(PASSWORD_MAX_LENGTH, { error: "Password is too long." }),
});

export const newPasswordSchema = z
  .string({ error: "Password is required." })
  .min(PASSWORD_MIN_LENGTH, { error: `Use at least ${PASSWORD_MIN_LENGTH} characters.` })
  .max(PASSWORD_MAX_LENGTH, { error: `Use at most ${PASSWORD_MAX_LENGTH} characters.` })
  .refine((value) => value.trim().length === value.length, {
    error: "Password can't start or end with a space.",
  });

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ error: "Current password is required." })
      .min(1, { error: "Current password is required." })
      .max(PASSWORD_MAX_LENGTH),
    newPassword: newPasswordSchema,
    confirmPassword: z.string({ error: "Confirm the new password." }),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    error: "Passwords don't match.",
    path: ["confirmPassword"],
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    error: "The new password must be different from the current one.",
    path: ["newPassword"],
  });

export type FieldErrors<K extends string> = Partial<Record<K, string[]>>;
