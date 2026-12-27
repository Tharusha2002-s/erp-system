import Link from "next/link";
import { Boxes } from "lucide-react";

export function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 rounded-lg px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#1f3864] text-white">
        <Boxes className="size-4" aria-hidden />
      </span>
      <span className="flex flex-col leading-tight whitespace-nowrap nav-collapsed:hidden">
        <span className="text-sm font-semibold">Retail Distribution</span>
        <span className="text-xs text-muted-foreground">Inventory &amp; sales</span>
      </span>
    </Link>
  );
}
