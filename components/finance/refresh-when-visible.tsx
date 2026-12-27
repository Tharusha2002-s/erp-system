"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Keeps a server-rendered figure fresh while the page stays open: re-fetches
 * the page's server data when the tab becomes visible again (back from another
 * app or tab, where money may have moved) and every `intervalMs` while it is
 * visible. Saving a payment, expense or purchase in this app already refreshes
 * the pages it touches (revalidatePath); this covers changes made elsewhere.
 */
export function RefreshWhenVisible({ intervalMs = 60_000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", refreshIfVisible);
    const timer = window.setInterval(refreshIfVisible, intervalMs);
    return () => {
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.clearInterval(timer);
    };
  }, [router, intervalMs]);
  return null;
}
