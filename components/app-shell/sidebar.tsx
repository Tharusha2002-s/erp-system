import { LogOut } from "lucide-react";
import { logout } from "@/lib/auth/actions";
import { Brand } from "./brand";
import { NavLinks } from "./nav-links";

export function Sidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex print:hidden">
      <div className="flex h-14 items-center border-b border-sidebar-border px-4">
        <Brand />
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-3">
        <NavLinks />
      </div>
      <div className="border-t border-sidebar-border p-3">
        {/* Plain form: works even before JavaScript has loaded. */}
        <form action={logout}>
          <button
            type="submit"
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-3 focus-visible:ring-sidebar-ring/50 focus-visible:outline-none"
          >
            <LogOut className="size-4" aria-hidden />
            Log out
          </button>
        </form>
      </div>
    </aside>
  );
}
