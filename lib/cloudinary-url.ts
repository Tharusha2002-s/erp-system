/**
 * Cloudinary delivery URLs with on-the-fly transformations (safe for the
 * client: only the public secure URL is involved, never credentials).
 * Inserts e.g. "c_fill,w_96,h_96,f_auto,q_auto" after "/image/upload/".
 */
export function cloudinaryVariant(secureUrl: string, options: { width: number; height?: number; crop?: "fill" | "fit" | "limit" }): string {
  const marker = "/image/upload/";
  const index = secureUrl.indexOf(marker);
  if (!secureUrl.startsWith("https://res.cloudinary.com/") || index === -1) return secureUrl;
  const parts = [
    `c_${options.crop ?? "fill"}`,
    `w_${options.width}`,
    ...(options.height ? [`h_${options.height}`] : []),
    "f_auto",
    "q_auto",
    "dpr_2.0",
  ];
  const head = secureUrl.slice(0, index + marker.length);
  return `${head}${parts.join(",")}/${secureUrl.slice(index + marker.length)}`;
}
