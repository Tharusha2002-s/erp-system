"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { isNativeApp } from "@/lib/native/platform";

/** Pages where "back" leaves the app instead of going to a previous page. */
const ROOT_PATHS = new Set(["/", "/dashboard", "/login"]);
const EXIT_WINDOW_MS = 2000;

/** Typed into a form on this page and not yet saved (Android back button warns before discarding it). */
let unsavedForm = false;

/** Closes the top open dialog, sheet or menu (Radix closes on Escape). Returns true if there was one. */
function closeOverlay(): boolean {
  const open = document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
  if (!open) return false;
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  return true;
}

/**
 * Android app behaviour (does nothing in a browser):
 *   - hides the splash screen once the site has rendered;
 *   - Android back button: closes an open dialog / menu first, asks before
 *     leaving a form with unsaved input, goes back a page otherwise, and on
 *     the dashboard or login needs a second press to leave (never closes the
 *     app by surprise; leaving only moves it to the background).
 */
export function NativeApp() {
  const pathname = usePathname();

  // A new page starts clean.
  useEffect(() => {
    unsavedForm = false;
  }, [pathname]);

  useEffect(() => {
    if (!isNativeApp()) return;
    document.documentElement.dataset.nativeApp = "android";
    void import("@capacitor/splash-screen").then(({ SplashScreen }) => SplashScreen.hide());

    const onInput = (event: Event) => {
      const form = (event.target as Element | null)?.closest?.("form");
      if (form && !form.hasAttribute("data-no-unsaved-warning")) unsavedForm = true;
    };
    const onSubmit = () => {
      unsavedForm = false;
    };
    document.addEventListener("input", onInput, true);
    document.addEventListener("submit", onSubmit, true);

    let lastBackAtRoot = 0;
    let removeListener: (() => void) | undefined;
    let disposed = false;
    void import("@capacitor/app").then(async ({ App }) => {
      const handle = await App.addListener("backButton", ({ canGoBack }) => {
        if (closeOverlay()) return;
        const path = window.location.pathname;
        if (unsavedForm && !window.confirm("Leave this page? What you typed in the form has not been saved.")) return;
        if (!ROOT_PATHS.has(path) && canGoBack) {
          window.history.back();
          return;
        }
        const now = Date.now();
        if (path === "/login" || now - lastBackAtRoot < EXIT_WINDOW_MS) {
          void App.minimizeApp();
          lastBackAtRoot = 0;
        } else {
          lastBackAtRoot = now;
          toast("Press back again to leave the app", { duration: EXIT_WINDOW_MS });
        }
      });
      if (disposed) void handle.remove();
      else {
        removeListener = () => void handle.remove();
        // Until this point Android's default "back" (previous page) applies.
        document.documentElement.dataset.nativeBack = "ready";
      }
    });

    return () => {
      disposed = true;
      removeListener?.();
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);

  return null;
}
