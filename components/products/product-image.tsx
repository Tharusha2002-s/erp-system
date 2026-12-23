import Image from "next/image";
import { ImageOff, Package } from "lucide-react";
import { cn } from "cn";
import { cloudinaryVariant } from "@/lib/cloudinary-url";

/**
 * Product photo served by Cloudinary at the size it's displayed. Cloudinary
 * already resizes and compresses, so Next's optimizer is bypassed.
 */
export function ProductImage({
  url,
  alt,
  size,
  className,
  crop = "fill",
}: {
  url: string | null;
  alt: string;
  size: number;
  className?: string;
  crop?: "fill" | "fit";
}) {
  if (!url) {
    return (
      <span
        className={cn("flex shrink-0 items-center justify-center rounded-lg border bg-muted text-muted-foreground", className)}
        style={{ width: size, height: size }}
        role="img"
        aria-label={`${alt}: no image`}
      >
        {size >= 96 ? <ImageOff className="size-8" aria-hidden /> : <Package className="size-4" aria-hidden />}
      </span>
    );
  }
  return (
    <Image
      src={cloudinaryVariant(url, { width: size, height: size, crop })}
      alt={alt}
      width={size}
      height={size}
      unoptimized
      className={cn("shrink-0 rounded-lg border bg-muted object-cover", crop === "fit" && "object-contain", className)}
    />
  );
}
