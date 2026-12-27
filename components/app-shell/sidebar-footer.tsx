"use client";

import type { ReactNode } from "react";
import { LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Tooltip } from "radix-ui";
import { cn } from "cn";
import { logout } from "@/lib/auth/actions";
import { saveSidebar } from "@/lib/sidebar";
import { useSidebarCollapsed } from "./nav-links";

const ROW = cn(
  "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium outline-none transition-colors",
  "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-3 focus-visible:ring-sidebar-ring/50",
  "nav-collapsed:size-10 nav-collapsed:justify-center nav-collapsed:px-0",
);

/** In the icon rail a button names itself in a tooltip; expanded, its label is visible. */
function WithTip({ label, collapsed, children }: { label: string; collapsed: boolean; children: ReactNode }) {
  if (!collapsed) return children;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="right" sideOffset={10} className="z-50 rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background shadow-md animate-in fade-in-0 zoom-in-95">
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Collapse / expand toggle and Log out at the foot of the desktop sidebar. */
export function SidebarFooter() {
  const collapsed = useSidebarCollapsed();
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const Toggle = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <Tooltip.Provider delayDuration={120}>
      <div className="flex flex-col gap-0.5 nav-collapsed:items-center">
        <WithTip label={toggleLabel} collapsed={collapsed}>
          <button type="button" className={ROW} onClick={() => saveSidebar(collapsed ? "expanded" : "collapsed")} aria-label={toggleLabel} data-testid="sidebar-toggle">
            <Toggle className="size-4 shrink-0" aria-hidden />
            <span className="nav-collapsed:hidden">{collapsed ? "Expand" : "Collapse"}</span>
          </button>
        </WithTip>
        {/* Plain form: works even before JavaScript has loaded. */}
        <form action={logout} className="contents">
          <WithTip label="Log out" collapsed={collapsed}>
            <button type="submit" className={ROW} aria-label={collapsed ? "Log out" : undefined}>
              <LogOut className="size-4 shrink-0" aria-hidden />
              <span className="nav-collapsed:hidden">Log out</span>
            </button>
          </WithTip>
        </form>
      </div>
    </Tooltip.Provider>
  );
}
