import "server-only";

import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";

/**
 * Cloudinary integration (SRS FR-PROD-10..13, Appendix C). Server-only: the
 * API secret is read from the environment here and never sent to a client.
 * PostgreSQL stores only the secure URL, public ID and metadata.
 */

// 4 MB: the whole upload request must stay under Vercel's 4.5 MB body limit.
// Phone photos are resized in the browser first (components/products/image-field.tsx).
export const PRODUCT_IMAGE_MAX_BYTES = 4 * 1024 * 1024; // 4 MB
export const PRODUCT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** Folder for product images. Overridable so tests can use a separate folder. */
function productFolder(): string {
  return process.env.CLOUDINARY_PRODUCTS_FOLDER || "retail-distribution/products";
}

/**
 * Folder for the business logo: a sibling of the product folder
 * (retail-distribution/branding; preview and test runs follow their own
 * product folder, so they never touch the real logo).
 */
function brandingFolder(): string {
  const products = productFolder().replace(/\/+$/, "");
  const parent = products.includes("/") ? products.slice(0, products.lastIndexOf("/")) : products;
  return `${parent}/branding`;
}

let configured = false;
function client() {
  if (!configured) {
    const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
    if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
      throw new Error("Cloudinary is not configured (CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET).");
    }
    cloudinary.config({
      cloud_name: CLOUDINARY_CLOUD_NAME,
      api_key: CLOUDINARY_API_KEY,
      api_secret: CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
  }
  return cloudinary;
}

/**
 * Identifies the real format from the file's first bytes. The browser's MIME
 * type and the file name are not trusted.
 */
export function sniffImageType(bytes: Uint8Array): (typeof PRODUCT_IMAGE_TYPES)[number] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export type ImageValidation = { ok: true; bytes: Buffer } | { ok: false; error: string };

/** Server-side file checks (FR-PROD-12): size and actual format. */
export async function validateProductImage(file: File): Promise<ImageValidation> {
  if (file.size === 0) return { ok: false, error: "The selected image is empty." };
  if (file.size > PRODUCT_IMAGE_MAX_BYTES) return { ok: false, error: "Image must be 4 MB or smaller." };
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!sniffImageType(bytes)) return { ok: false, error: "Use a JPEG, PNG or WebP image." };
  return { ok: true, bytes };
}

export type UploadedImage = {
  url: string;
  publicId: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
};

export function uploadProductImage(bytes: Buffer): Promise<UploadedImage> {
  return uploadImage(bytes, productFolder());
}

/** The business logo shown on printed reports, invoices and GRNs. */
export function uploadBusinessLogo(bytes: Buffer): Promise<UploadedImage> {
  return uploadImage(bytes, brandingFolder());
}

async function uploadImage(bytes: Buffer, folder: string): Promise<UploadedImage> {
  const result = await new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = client().uploader.upload_stream(
      {
        folder,
        resource_type: "image",
        allowed_formats: ["jpg", "png", "webp"],
        unique_filename: true,
        overwrite: false,
        // Keep stored originals reasonable: fit within 1600x1600, never upscale.
        transformation: [{ width: 1600, height: 1600, crop: "limit" }],
      },
      (error, response) => {
        if (error || !response) reject(error ?? new Error("Empty Cloudinary response"));
        else resolve(response);
      },
    );
    stream.end(bytes);
  });

  return {
    url: result.secure_url,
    publicId: result.public_id,
    width: result.width,
    height: result.height,
    format: result.format,
    bytes: result.bytes,
  };
}

/**
 * Deletes an image. Returns false (and logs) instead of throwing, because it
 * always runs after the database no longer references the image.
 */
export async function deleteImage(publicId: string): Promise<boolean> {
  try {
    const result = (await client().uploader.destroy(publicId, { invalidate: true, resource_type: "image" })) as {
      result?: string;
    };
    if (result.result === "ok" || result.result === "not found") return true;
    console.error("[cloudinary] unexpected destroy result", publicId, result);
    return false;
  } catch (error) {
    console.error("[cloudinary] failed to delete image", publicId, error);
    return false;
  }
}
