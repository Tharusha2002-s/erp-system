import { Prisma } from "@/lib/generated/prisma/client";

/** Result returned by form Server Actions to `useActionState`. */
export type FormState<F extends string = string> = {
  ok?: boolean;
  message?: string;
  error?: string;
  fieldErrors?: Partial<Record<F, string[]>>;
};

/** Result returned by button-style Server Actions (status change, delete). */
export type ActionResult = { ok: true; message: string } | { ok: false; error: string };

export const GENERIC_ERROR = "Something went wrong. Please try again.";

/** Unique-constraint violation on the given column (Prisma P2002). */
export function isUniqueViolation(error: unknown, column?: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false;
  if (!column) return true;
  const target = JSON.stringify(error.meta ?? {});
  return target.includes(column);
}

/** Foreign-key restriction (record still referenced elsewhere). */
export function isForeignKeyViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2003" || error.code === "P2014");
}

/** Record not found (deleted or wrong id). */
export function isNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025";
}
