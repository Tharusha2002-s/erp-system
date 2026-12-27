import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { Geist, Geist_Mono, Noto_Sans_Sinhala } from "next/font/google";
import { NativeApp } from "@/components/native/native-app";
import { ThemeSync } from "@/components/theme/theme-sync";
import { SIDEBAR_SCRIPT } from "@/lib/sidebar";
import { THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Sinhala product names must render correctly everywhere (SRS FR-PROD-09).
const notoSinhala = Noto_Sans_Sinhala({
  variable: "--font-noto-sinhala",
  subsets: ["sinhala"],
});

export const metadata: Metadata = {
  title: {
    default: "Retail Distribution",
    template: "%s · Retail Distribution",
  },
  description: "Retail distribution and inventory management",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets class="dark" before hydration; that difference is expected.
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${notoSinhala.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* Light / dark before the first paint, so a dark page never flashes white. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* Expanded or collapsed sidebar before the first paint, so the page never shifts. */}
        <script dangerouslySetInnerHTML={{ __html: SIDEBAR_SCRIPT }} />
      </head>
      <body className="min-h-full bg-background text-foreground">
        {children}
        <ThemeSync />
        {/* Android app only: splash, back button, unsaved-form warning. It reads the
            path, so it streams in after the prerendered page (renders nothing). */}
        <Suspense fallback={null}>
          <NativeApp />
        </Suspense>
        {/* Real-user loading speed (Core Web Vitals) from the owner's own devices, shown in
            the Vercel dashboard (Speed Insights). Only on Vercel, where its script is served
            from this site (/_vercel/...); it records page timings and the page address, never
            business data. Reads the path, so it streams in behind its own boundary. */}
        {process.env.VERCEL ? (
          <Suspense fallback={null}>
            <SpeedInsights />
          </Suspense>
        ) : null}
      </body>
    </html>
  );
}
