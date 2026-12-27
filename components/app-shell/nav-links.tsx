"use client";

import { Suspense, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { Collapsible, Popover, Tooltip } from "radix-ui";
import { cn } from "cn";
import { NAV_TREE, type NavEntry, activeNav } from "@/lib/navigation";
import { readSidebar, subscribeSidebar } from "@/lib/sidebar";

type Active = { entry: string | null; child: string | null };
const NONE: Active = { entry: null, child: null };

/** Whether the desktop sidebar is collapsed to icons (always false on the server). */
export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribeSidebar, () => readSidebar() === "collapsed", () => false);
}

const ROW = cn(
  "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium outline-none transition-colors pointer-coarse:min-h-11",
  "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
  "focus-visible:ring-3 focus-visible:ring-sidebar-ring/50",
);
const TIP = "z-50 rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background shadow-md animate-in fade-in-0 zoom-in-95";

// ---------------------------------------------------------------- tree ---

/**
 * Expanded sidebar and the phone drawer: groups open and close (chevron),
 * their pages indented under a guide line. The group of the current page opens
 * by itself, also when a page is opened from a link or typed in; groups the
 * owner opened stay open while moving around.
 */
function NavTree({ active, onNavigate }: { active: Active; onNavigate?: () => void }) {
  const [open, setOpen] = useState<string[]>(() => (active.entry ? [active.entry] : []));
  const [shown, setShown] = useState(active.entry);
  if (active.entry !== shown) {
    // A new page: open its group (adjusting state while rendering, no effect needed).
    setShown(active.entry);
    if (active.entry && !open.includes(active.entry)) setOpen([...open, active.entry]);
  }
  const toggle = (key: string, next: boolean) => setOpen((keys) => (next ? [...keys, key] : keys.filter((k) => k !== key)));

  return (
    <nav aria-label="Main">
      <ul className="flex flex-col gap-0.5">
        {NAV_TREE.map((entry) => (
          <li key={entry.key}>
            {entry.href ? (
              <TreeLink entry={entry} active={active.entry === entry.key} onNavigate={onNavigate} />
            ) : (
              <TreeGroup entry={entry} active={active} open={open.includes(entry.key)} onOpenChange={(next) => toggle(entry.key, next)} onNavigate={onNavigate} />
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

function TreeLink({ entry, active, onNavigate }: { entry: NavEntry; active: boolean; onNavigate?: () => void }) {
  const Icon = entry.icon;
  return (
    <Link href={entry.href!} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cn(ROW, active && "bg-sidebar-accent text-sidebar-accent-foreground")}>
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="truncate nav-collapsed:hidden">{entry.label}</span>
    </Link>
  );
}

function TreeGroup({ entry, active, open, onOpenChange, onNavigate }: { entry: NavEntry; active: Active; open: boolean; onOpenChange: (open: boolean) => void; onNavigate?: () => void }) {
  const Icon = entry.icon;
  const inGroup = active.entry === entry.key;
  return (
    <Collapsible.Root open={open} onOpenChange={onOpenChange}>
      <Collapsible.Trigger
        className={cn(ROW, "group/trigger", inGroup && "text-sidebar-accent-foreground", inGroup && !open && "bg-sidebar-accent/70")}
        data-active={inGroup || undefined}
        data-testid={`nav-group-${entry.key}`}
      >
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="truncate nav-collapsed:hidden">{entry.label}</span>
        {inGroup && !open && <span className="size-1.5 shrink-0 rounded-full bg-sidebar-primary nav-collapsed:hidden" aria-hidden />}
        <ChevronDown
          className="ml-auto size-4 shrink-0 text-sidebar-foreground/50 transition-transform duration-200 group-data-[state=open]/trigger:rotate-180 motion-reduce:transition-none nav-collapsed:hidden"
          aria-hidden
        />
      </Collapsible.Trigger>
      <Collapsible.Content className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:animate-none nav-collapsed:hidden">
        <ul className="mt-0.5 mb-1 ml-[1.3rem] flex flex-col gap-0.5 border-l border-sidebar-border pl-2.5">
          {entry.children!.map((child) => {
            const current = active.child === child.href;
            return (
              <li key={child.href}>
                <Link
                  href={child.href}
                  onClick={onNavigate}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "relative flex items-center rounded-md px-2.5 py-1.5 text-[0.8125rem] outline-none transition-colors pointer-coarse:min-h-11",
                    "text-sidebar-foreground/65 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-3 focus-visible:ring-sidebar-ring/50",
                    current &&
                      "bg-sidebar-accent font-medium text-sidebar-accent-foreground before:absolute before:inset-y-1.5 before:-left-[0.7rem] before:w-0.5 before:rounded-full before:bg-sidebar-primary",
                  )}
                >
                  {child.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

// ---------------------------------------------------------------- rail ---

/**
 * Collapsed desktop sidebar: icons only. Each icon names itself in a tooltip
 * (hover or keyboard focus); a group's icon opens its pages in a panel beside
 * the rail, which closes when a page is chosen, on Escape or on a click outside.
 */
function NavRail({ active }: { active: Active }) {
  return (
    <Tooltip.Provider delayDuration={120} skipDelayDuration={300}>
      <nav aria-label="Main">
        <ul className="flex flex-col items-center gap-1">
          {NAV_TREE.map((entry) => (
            <li key={entry.key}>{entry.href ? <RailLink entry={entry} active={active.entry === entry.key} /> : <RailGroup entry={entry} active={active} />}</li>
          ))}
        </ul>
      </nav>
    </Tooltip.Provider>
  );
}

const RAIL_BUTTON = cn(
  "relative flex size-10 items-center justify-center rounded-lg outline-none transition-colors",
  "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-3 focus-visible:ring-sidebar-ring/50",
  "data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground",
);

function RailLink({ entry, active }: { entry: NavEntry; active: boolean }) {
  const Icon = entry.icon;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <Link href={entry.href!} aria-label={entry.label} aria-current={active ? "page" : undefined} data-active={active} className={RAIL_BUTTON}>
          <Icon className="size-[1.125rem]" aria-hidden />
        </Link>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="right" sideOffset={10} className={TIP}>
          {entry.label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function RailGroup({ entry, active }: { entry: NavEntry; active: Active }) {
  const Icon = entry.icon;
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState(false);
  const inGroup = active.entry === entry.key;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip.Root open={tip && !open} onOpenChange={setTip}>
        <Tooltip.Trigger asChild>
          <Popover.Trigger aria-label={entry.label} data-active={inGroup} className={RAIL_BUTTON} data-testid={`nav-group-${entry.key}`}>
            <Icon className="size-[1.125rem]" aria-hidden />
            {inGroup && <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-sidebar-primary" aria-hidden />}
          </Popover.Trigger>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="right" sideOffset={10} className={TIP}>
            {entry.label}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          sideOffset={12}
          collisionPadding={8}
          className="z-50 w-60 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg outline-none animate-in fade-in-0 zoom-in-95 slide-in-from-left-2"
        >
          <p className="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">{entry.label}</p>
          <ul className="flex flex-col gap-0.5" aria-label={entry.label}>
            {entry.children!.map((child) => {
              const current = active.child === child.href;
              return (
                <li key={child.href}>
                  <Link
                    href={child.href}
                    onClick={() => setOpen(false)}
                    aria-current={current ? "page" : undefined}
                    className={cn(
                      "flex rounded-md px-2.5 py-2 text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent",
                      current ? "bg-accent font-medium text-accent-foreground" : "text-popover-foreground/80",
                    )}
                  >
                    {child.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

// ------------------------------------------------------------- exports ---

function ActiveSidebarNav() {
  const active = useCurrentNav();
  return useSidebarCollapsed() ? <NavRail active={active} /> : <NavTree active={active} />;
}

function ActiveNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return <NavTree active={useCurrentNav()} onNavigate={onNavigate} />;
}

function useCurrentNav(): Active {
  const pathname = usePathname();
  const report = useSearchParams().get("report");
  return activeNav(pathname, report);
}

/**
 * Desktop sidebar menu (tree or icon rail). The current path is URL data that
 * dynamic routes only know at request time, so the highlight streams in behind
 * a Suspense boundary; until then the same menu renders without it.
 */
export function SidebarNav() {
  return (
    <Suspense fallback={<NavTree active={NONE} />}>
      <ActiveSidebarNav />
    </Suspense>
  );
}

/** Phone / tablet drawer menu: the tree; choosing a page closes the drawer. */
export function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Suspense fallback={<NavTree active={NONE} onNavigate={onNavigate} />}>
      <ActiveNavLinks onNavigate={onNavigate} />
    </Suspense>
  );
}
