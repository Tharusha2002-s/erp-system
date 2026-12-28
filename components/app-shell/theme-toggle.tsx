"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { Tooltip } from "radix-ui";
import { Button } from "@/components/ui/button";
import { isDark, readTheme, saveTheme, subscribeTheme } from "@/lib/theme";

const TIP = "z-50 rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background shadow-md animate-in fade-in-0 zoom-in-95";

/** Whether the page shows dark now (the saved choice, or the device's for "System"). */
function shownDark(): boolean {
  return isDark(readTheme(), typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches);
}

/**
 * One-click light / dark switch beside the account menu (T128). It uses the
 * same saved choice as the menu's Appearance options (lib/theme.ts), so the
 * two always agree. The icon follows the <html> class through CSS, so it is
 * right from the first paint; the label follows the saved choice.
 */
export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribeTheme, shownDark, () => false);
  const label = dark ? "Switch to Light Mode" : "Switch to Dark Mode";

  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={label}
            data-testid="theme-toggle"
            onClick={() => saveTheme(document.documentElement.classList.contains("dark") ? "light" : "dark")}
          >
            <Moon className="transition-transform duration-200 dark:hidden" aria-hidden />
            <Sun className="hidden transition-transform duration-200 dark:block" aria-hidden />
          </Button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="bottom" sideOffset={6} className={TIP}>
            {label}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
