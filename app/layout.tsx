import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Noto_Sans_Sinhala } from "next/font/google";
import { NativeApp } from "@/components/native/native-app";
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
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${notoSinhala.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-background text-foreground">
        {children}
        {/* Android app only: splash, back button, unsaved-form warning. It reads the
            path, so it streams in after the prerendered page (renders nothing). */}
        <Suspense fallback={null}>
          <NativeApp />
        </Suspense>
      </body>
    </html>
  );
}
