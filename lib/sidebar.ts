/**
 * Desktop sidebar: expanded (icons and names) or collapsed (an icon rail).
 *
 *  - Stored per device in localStorage, like the theme: a display preference.
 *  - SIDEBAR_SCRIPT runs in <head> before the page paints and marks <html>
 *    with data-nav="collapsed", so the sidebar width and the page margin
 *    (CSS variable --app-sidebar-width in globals.css) are right from the
 *    first frame, with no jump after the page loads.
 *  - Phones and tablets always use the slide-in drawer; this only affects
 *    wide screens.
 */

export type SidebarMode = "expanded" | "collapsed";

export const SIDEBAR_KEY = "sidebar";
const CHANGE_EVENT = "app-sidebar-change";

export const SIDEBAR_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(SIDEBAR_KEY)})==="collapsed")document.documentElement.dataset.nav="collapsed"}catch(_){}})()`;

export function parseSidebar(value: string | null | undefined): SidebarMode {
  return value === "collapsed" ? "collapsed" : "expanded";
}

export function readSidebar(): SidebarMode {
  try {
    return parseSidebar(localStorage.getItem(SIDEBAR_KEY));
  } catch {
    return "expanded";
  }
}

export function saveSidebar(mode: SidebarMode): void {
  try {
    localStorage.setItem(SIDEBAR_KEY, mode);
  } catch {
    // storage unavailable: applies to this page only
  }
  if (mode === "collapsed") document.documentElement.dataset.nav = "collapsed";
  else delete document.documentElement.dataset.nav;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** For useSyncExternalStore: changed here or in another tab. */
export function subscribeSidebar(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== SIDEBAR_KEY) return;
    const mode = parseSidebar(event.newValue);
    if (mode === "collapsed") document.documentElement.dataset.nav = "collapsed";
    else delete document.documentElement.dataset.nav;
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
