import type { MetadataRoute } from "next";

/**
 * Web app manifest (/manifest.webmanifest, linked from every page by Next.js).
 * Lets Chrome on Android offer "Install app" / "Add to Home screen": the site
 * then opens full screen from its own icon, like the Android app. Both load
 * the live site, so every deployment reaches them without reinstalling.
 *
 * Public (proxy.ts skips paths with a file extension) and static: it holds no
 * business data, only the app's name, colours and icons. Icons come from
 * `npm run brand:icons` (public/icons).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Retail Distribution",
    short_name: "Retail Dist",
    description: "Retail distribution and inventory management",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
