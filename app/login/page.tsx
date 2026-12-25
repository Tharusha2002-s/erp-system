import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BarChart3, Boxes, Layers, ShieldCheck, Truck } from "lucide-react";
import { NetworkCanvas } from "@/components/auth/network-canvas";
import { DEFAULT_AFTER_LOGIN_PATH } from "@/lib/auth/constants";
import { getOptionalSession } from "@/lib/auth/dal";
import { getLetterhead } from "@/lib/business-context";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

/**
 * Already signed in with a valid session? Go straight to the dashboard. If the
 * database can't be reached just now, show the sign-in form instead of an
 * error page (signing in then reports the problem in plain words).
 */
async function RedirectIfSignedIn() {
  let signedIn = false;
  try {
    signedIn = Boolean(await getOptionalSession());
  } catch (error) {
    console.error("[login] session check failed", error);
  }
  if (signedIn) redirect(DEFAULT_AFTER_LOGIN_PATH);
  return null;
}

function FormSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-hidden>
      <div className="h-16 animate-pulse rounded-lg bg-muted" />
      <div className="h-16 animate-pulse rounded-lg bg-muted" />
      <div className="mt-2 h-10 animate-pulse rounded-lg bg-muted" />
    </div>
  );
}

/** The business name is decoration here: a database hiccup must never break the sign-in page. */
async function BusinessName() {
  let name = "Retail Distribution";
  try {
    name = (await getLetterhead()).name;
  } catch (error) {
    console.error("[login] business name unavailable", error);
  }
  return <>{name}</>;
}

const FEATURES = [
  { icon: Layers, text: "Batch-wise stock from every GRN" },
  { icon: Truck, text: "Deliveries with Sinhala invoices" },
  { icon: BarChart3, text: "Live reports, A4 and Excel" },
];

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] bg-background lg:grid-rows-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(26rem,1fr)]">
      <Suspense fallback={null}>
        <RedirectIfSignedIn />
      </Suspense>

      {/* Interactive artwork: a generated distribution network (components/auth/network-canvas.tsx). */}
      <section
        className="relative h-56 overflow-hidden bg-[radial-gradient(ellipse_at_30%_20%,#2c5190_0%,#1f3864_45%,#0f1f3d_100%)] text-white sm:h-64 lg:h-auto"
        aria-label="Retail distribution network"
      >
        <NetworkCanvas />
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2.5 p-5 pt-[max(1.25rem,env(safe-area-inset-top))] lg:p-10">
          <span className="flex size-10 items-center justify-center rounded-xl bg-white text-[#1f3864] shadow-lg shadow-black/20">
            <Boxes className="size-5" aria-hidden />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="font-semibold">
              <Suspense fallback="Retail Distribution">
                <BusinessName />
              </Suspense>
            </span>
            <span className="text-xs text-white/70">Inventory &amp; sales management</span>
          </span>
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden flex-col gap-5 bg-gradient-to-t from-[#0f1f3d]/90 via-[#0f1f3d]/40 to-transparent p-10 pt-24 lg:flex">
          <p className="max-w-md text-3xl leading-tight font-semibold tracking-tight text-balance">Stock, deliveries and payments in one place.</p>
          <ul className="flex flex-wrap gap-2">
            {FEATURES.map(({ icon: Icon, text }) => (
              <li key={text} className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs text-white/90 backdrop-blur-sm">
                <Icon className="size-3.5" aria-hidden />
                {text}
              </li>
            ))}
          </ul>
          <p className="text-xs text-white/50">Move over the map, tap to send deliveries, or press Generate for a new network.</p>
        </div>
      </section>

      <section className="flex items-start justify-center px-4 pt-8 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:items-center sm:py-12 lg:px-12">
        <div className="flex w-full max-w-sm flex-col gap-6">
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-semibold tracking-[0.18em] text-[#1f3864] uppercase dark:text-sky-300">Welcome back</p>
            <h1 className="font-heading text-2xl leading-snug font-semibold tracking-tight">Sign in</h1>
            <p className="text-sm text-muted-foreground">Owner access only. Use the email and password set for this business.</p>
          </div>
          <Suspense fallback={<FormSkeleton />}>
            <LoginForm />
          </Suspense>
          <p className="flex items-center gap-2 border-t pt-4 text-xs text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-emerald-600" aria-hidden />
            Encrypted connection · sessions expire after 7 days · repeated wrong passwords are blocked
          </p>
        </div>
      </section>
    </main>
  );
}
