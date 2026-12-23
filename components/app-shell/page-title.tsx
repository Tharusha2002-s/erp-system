"use client";

import { Suspense } from "react";
import { usePathname } from "next/navigation";
import { NAV_ITEMS } from "@/lib/navigation";

const EXTRA_TITLES: Record<string, string> = {
  "/account": "Account",
};

const TITLE_CLASS = "truncate text-base font-semibold tracking-tight sm:text-lg";

function CurrentTitle() {
  const pathname = usePathname();
  const item = NAV_ITEMS.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`));
  const title = item?.label ?? EXTRA_TITLES[pathname] ?? "";
  return <h1 className={TITLE_CLASS}>{title}</h1>;
}

/**
 * The current page's title, shown in the header as the page's <h1>. Behind
 * Suspense because dynamic routes (e.g. /shops/[id]) only know the URL at
 * request time.
 */
export function PageTitle() {
  return (
    <Suspense fallback={<span className="block h-6 w-28 animate-pulse rounded bg-muted" aria-hidden />}>
      <CurrentTitle />
    </Suspense>
  );
}
