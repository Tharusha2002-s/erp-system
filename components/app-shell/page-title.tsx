"use client";

import { usePathname } from "next/navigation";
import { NAV_ITEMS } from "@/lib/navigation";

const EXTRA_TITLES: Record<string, string> = {
  "/account": "Account",
};

/** The current page's title, shown in the header as the page's <h1>. */
export function PageTitle() {
  const pathname = usePathname();
  const item = NAV_ITEMS.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`));
  const title = item?.label ?? EXTRA_TITLES[pathname] ?? "";

  return <h1 className="truncate text-base font-semibold tracking-tight sm:text-lg">{title}</h1>;
}
