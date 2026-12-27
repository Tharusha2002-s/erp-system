import { Brand } from "./brand";
import { SidebarNav } from "./nav-links";
import { SidebarFooter } from "./sidebar-footer";

/**
 * Desktop sidebar (lg screens and wider): expanded with names, or collapsed
 * to an icon rail with the toggle at its foot. Its width is the CSS variable
 * --app-sidebar-width, which the page margin uses too (app layout).
 */
export function Sidebar() {
  return (
    <aside
      data-desktop-sidebar
      className="fixed inset-y-0 left-0 z-40 hidden w-(--app-sidebar-width) flex-col overflow-hidden border-r border-sidebar-border bg-sidebar pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] text-sidebar-foreground transition-[width] duration-200 ease-out motion-reduce:transition-none lg:flex print:hidden"
    >
      <div className="flex h-14 shrink-0 items-center border-b border-sidebar-border px-4 nav-collapsed:justify-center nav-collapsed:px-0">
        <Brand />
      </div>
      <div className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-3 nav-collapsed:px-0">
        <SidebarNav />
      </div>
      <div className="shrink-0 border-t border-sidebar-border p-3 nav-collapsed:px-0">
        <SidebarFooter />
      </div>
    </aside>
  );
}
