import { z } from "zod";

/**
 * Server-side validation for master data forms. All text is trimmed and
 * Unicode-normalised to NFC so Sinhala names compare and search reliably
 * regardless of the keyboard/IME that typed them (SRS FR-PROD-09).
 */

const clean = (value: unknown) => (typeof value === "string" ? value.normalize("NFC").trim() : "");

export const requiredText = (label: string, max: number) =>
  z.preprocess(
    clean,
    z
      .string()
      .min(1, { error: `${label} is required.` })
      .max(max, { error: `${label} must be ${max} characters or fewer.` }),
  );

export const optionalText = (label: string, max: number) =>
  z.preprocess(
    clean,
    z
      .string()
      .max(max, { error: `${label} must be ${max} characters or fewer.` })
      .transform((value) => (value === "" ? null : value)),
  );

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID_RE.test(value);

const optionalId = (label: string) =>
  z.preprocess(clean, z.string().refine((v) => v === "" || UUID_RE.test(v), { error: `Choose a valid ${label}.` }))
    .transform((value) => (value === "" ? null : value));

const requiredId = (label: string) =>
  z.preprocess(clean, z.string().min(1, { error: `Choose a ${label}.` }).regex(UUID_RE, { error: `Choose a valid ${label}.` }));

/** Checkbox / switch: present ("on") = true. */
const checkbox = z.preprocess((value) => value === "on" || value === "true", z.boolean());

export const optionalEmail = z.preprocess(
  (value) => clean(value).toLowerCase(),
  z
    .string()
    .max(254, { error: "Email is too long." })
    .refine((v) => v === "" || z.email().safeParse(v).success, { error: "Enter a valid email address." })
    .transform((value) => (value === "" ? null : value)),
);

/** Digits with optional + ( ) - and spaces; 7-15 digits (local or international). */
export const optionalPhone = z.preprocess(
  clean,
  z
    .string()
    .max(30, { error: "Phone number is too long." })
    .refine((v) => v === "" || (/^[0-9+()\-\s]+$/.test(v) && (v.match(/\d/g)?.length ?? 0) >= 7 && (v.match(/\d/g)?.length ?? 0) <= 15), {
      error: "Enter a valid phone number (7-15 digits).",
    })
    .transform((value) => (value === "" ? null : value.replace(/\s+/g, " "))),
);

// -------------------------------------------------------------- product ---

export const SKU_MAX = 50;

export const productSchema = z.object({
  nameEn: requiredText("English name", 200),
  nameSi: optionalText("Sinhala name", 200),
  sku: z.preprocess(
    (value) => clean(value).toUpperCase(),
    z
      .string()
      .max(SKU_MAX, { error: `Product code must be ${SKU_MAX} characters or fewer.` })
      .refine((v) => v === "" || /^[A-Z0-9][A-Z0-9._\-/]*$/.test(v), {
        error: "Use letters, numbers and . _ - / only (no spaces).",
      })
      .transform((value) => (value === "" ? null : value)),
  ),
  description: optionalText("Description", 2000),
  categoryId: optionalId("category"),
  unitId: requiredId("unit"),
  minimumStock: z.preprocess(
    (value) => (clean(value) === "" ? "0" : clean(value)),
    z.string().regex(/^\d{1,11}(\.\d{1,3})?$/, { error: "Enter a number of 0 or more (up to 3 decimals)." }),
  ),
  isActive: checkbox,
  removeImage: checkbox,
});
export type ProductInput = z.infer<typeof productSchema>;
export type ProductField = keyof ProductInput | "image";

// ------------------------------------------------------------- category ---

export const categorySchema = z.object({
  name: requiredText("Category name", 100),
  isActive: checkbox,
});

// ------------------------------------------------------------- supplier ---

export const supplierSchema = z.object({
  name: requiredText("Supplier name", 200),
  contactPerson: optionalText("Contact person", 100),
  phone: optionalPhone,
  email: optionalEmail,
  address: optionalText("Address", 500),
  registrationNo: optionalText("Registration number", 50),
  notes: optionalText("Notes", 2000),
  isActive: checkbox,
});
export type SupplierInput = z.infer<typeof supplierSchema>;

// ----------------------------------------------------------------- shop ---

export const shopSchema = z.object({
  name: requiredText("Shop name", 200),
  ownerName: optionalText("Owner / contact person", 100),
  phone: optionalPhone,
  email: optionalEmail,
  address: optionalText("Address", 500),
  city: optionalText("City", 100),
  notes: optionalText("Notes", 2000),
  isActive: checkbox,
});
export type ShopInput = z.infer<typeof shopSchema>;

/** Field errors from a failed parse, in the FormState shape. */
export function fieldErrorsOf(error: z.ZodError): Record<string, string[]> {
  return z.flattenError(error).fieldErrors as Record<string, string[]>;
}
