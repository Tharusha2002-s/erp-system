import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
    serverActions: {
      // Product photos up to 4 MB (validated server-side) + the rest of the form.
      // 4.5 MB is also the most Vercel accepts for any request body.
      bodySizeLimit: "4.5mb",
    },
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  poweredByHeader: false,
  async redirects() {
    return [{ source: "/", destination: "/dashboard", permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Browser features the app never uses are switched off for every page (and anything
          // injected into one): microphone, location, payments, USB / serial / HID devices,
          // Bluetooth (receipts print through RawBT, not the page) and ad-interest tracking.
          // The camera stays allowed for this site only (product photos).
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), browsing-topics=()",
          },
          // No framing, no plugins, no <base> hijack, forms post only to this site.
          // (Script sources are not restricted: that needs per-request nonces,
          // which would turn every cached page dynamic.)
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
          // HTTPS only (browsers ignore this header on plain-http localhost).
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
