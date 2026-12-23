import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Boxes } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { DEFAULT_AFTER_LOGIN_PATH } from "@/lib/auth/constants";
import { getOptionalSession } from "@/lib/auth/dal";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

/** Already signed in with a valid session? Go straight to the dashboard. */
async function RedirectIfSignedIn() {
  if (await getOptionalSession()) redirect(DEFAULT_AFTER_LOGIN_PATH);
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

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/40 px-4 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <Suspense fallback={null}>
        <RedirectIfSignedIn />
      </Suspense>
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex items-center justify-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Boxes className="size-5" aria-hidden />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="font-semibold">Retail Distribution</span>
            <span className="text-xs text-muted-foreground">Inventory &amp; sales management</span>
          </span>
        </div>
        <Card>
          <CardHeader>
            {/* CardTitle renders a div; the page needs a real heading. */}
            <h1 data-slot="card-title" className="font-heading text-xl leading-snug font-medium">
              Sign in
            </h1>
            <CardDescription>Owner access only.</CardDescription>
          </CardHeader>
          <CardContent>
            <Suspense fallback={<FormSkeleton />}>
              <LoginForm />
            </Suspense>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
