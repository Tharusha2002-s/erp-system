"use client";

import { Toaster as Sonner } from "sonner";

/** Success / error notifications (bottom-centre on phones, bottom-right on desktop). */
export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      closeButton
      // Clear of the Android gesture / navigation bar in the app (0 in browsers).
      offset={{ bottom: "calc(24px + env(safe-area-inset-bottom, 0px))" }}
      mobileOffset={{ bottom: "calc(16px + env(safe-area-inset-bottom, 0px))" }}
      toastOptions={{
        classNames: {
          toast: "!rounded-xl !border !border-border !bg-popover !text-popover-foreground !shadow-lg",
          description: "!text-muted-foreground",
        },
      }}
    />
  );
}
