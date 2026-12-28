/**
 * Light / dark appearance, chosen per device (account menu → Appearance).
 *
 *  - "light" (default, the look the app always had), "dark", or "system"
 *    (follows the phone / computer setting and changes with it).
 *  - Stored in localStorage only: it is a display preference, not business
 *    data, and needs no server round trip.
 *  - THEME_SCRIPT runs in <head> before the page paints, so a dark page never
 *    flashes white on load.
 *  - Dark colours apply on screen only (globals.css): printouts and the paper
 *    documents (invoices, receipts, reports, statements, GRNs) stay black on white.
 */

export type Theme = "light" | "dark" | "system";

export const THEME_KEY = "theme";
export const THEMES: { value: Theme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

const DARK_QUERY = "(prefers-color-scheme: dark)";
const CHANGE_EVENT = "app-theme-change";

export function parseTheme(value: string | null | undefined): Theme {
  return value === "dark" || value === "system" ? value : "light";
}

/** Whether `theme` shows dark, given the device preference. */
export function isDark(theme: Theme, systemPrefersDark: boolean): boolean {
  return theme === "dark" || (theme === "system" && systemPrefersDark);
}

/** Inline <head> script: applies the stored theme before first paint (no flash). Kept tiny and dependency-free. */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_KEY)});var d=t==="dark"||(t==="system"&&matchMedia(${JSON.stringify(DARK_QUERY)}).matches);document.documentElement.classList.toggle("dark",d)}catch(_){}})()`;

export function readTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return "light";
  }
}

function systemPrefersDark(): boolean {
  return typeof matchMedia === "function" && matchMedia(DARK_QUERY).matches;
}

/** Puts the current theme on <html> and, in the Android app, matches the status-bar icons to it. */
export function applyTheme(theme: Theme = readTheme()): void {
  const dark = isDark(theme, systemPrefersDark());
  // The class only: globals.css applies the dark colours (and color-scheme) on screen, never in print.
  document.documentElement.classList.toggle("dark", dark);
  void import("@capacitor/core")
    .then(({ Capacitor, SystemBars, SystemBarsStyle }) => {
      // Dark = light icons on a dark background; Light = dark icons on a light background.
      if (Capacitor.isNativePlatform()) return SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
    })
    .catch(() => undefined); // an older app build without the system-bars API keeps its icons
}

/** While <html> has this class the colours ease into the new theme (globals.css); never on page load. */
export const THEME_TRANSITION_CLASS = "theme-transition";
const TRANSITION_MS = 250;
let transitionTimer: ReturnType<typeof setTimeout> | undefined;

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // storage unavailable: applies to this page only
  }
  const root = document.documentElement;
  root.classList.add(THEME_TRANSITION_CLASS);
  clearTimeout(transitionTimer);
  transitionTimer = setTimeout(() => root.classList.remove(THEME_TRANSITION_CLASS), TRANSITION_MS);
  applyTheme(theme);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** For useSyncExternalStore: the choice changed here, in another tab, or (for "system") on the device. */
export function subscribeTheme(onChange: () => void): () => void {
  const media = typeof matchMedia === "function" ? matchMedia(DARK_QUERY) : null;
  const onSystem = () => {
    if (readTheme() === "system") applyTheme("system");
    onChange();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_KEY) return;
    applyTheme();
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  media?.addEventListener("change", onSystem);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
    media?.removeEventListener("change", onSystem);
  };
}
