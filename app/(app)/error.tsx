"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Error boundary for every signed-in page. It never shows the error's
 * message or stack: in production a server error arrives with a generic
 * message and a `digest` (shown as a reference to match the server log),
 * so nothing internal (SQL, costs, stack traces) can reach the screen.
 * The app shell (menu, header) stays usable around it.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  useEffect(() => {
    // Browser console only (the server already logged the full error with this digest).
    console.error("Page error", digest ?? "");
  }, [digest]);

  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-4 py-16 text-center" role="alert" data-testid="app-error">
      <span className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <TriangleAlert className="size-6" aria-hidden />
      </span>
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">
        This page couldn&apos;t be shown. Nothing was saved or changed by this error. Try again; if it keeps happening, check your internet connection.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button type="button" onClick={() => retry()}>
          <RotateCcw aria-hidden />
          Try again
        </Button>
        <Button asChild variant="outline">
          <Link href="/dashboard">Go to the dashboard</Link>
        </Button>
      </div>
      {digest && <p className="text-xs text-muted-foreground">Reference: {digest}</p>}
    </div>
  );
}
