"use client";

import { type ComponentProps, useState } from "react";
import { toast } from "sonner";
import { downloadInApp } from "@/lib/native/files";
import { isNativeApp } from "@/lib/native/platform";

/**
 * A download link that also works in the Android app: the browser downloads
 * it as usual; the app fetches it and opens the share sheet (save to Files /
 * Drive, open in Excel, send on WhatsApp), because a WebView ignores downloads.
 */
export function DownloadLink({ href, shareTitle, onClick, ...props }: ComponentProps<"a"> & { href: string; shareTitle: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <a
      {...props}
      href={href}
      aria-busy={busy || undefined}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || !isNativeApp()) return;
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        downloadInApp(href, shareTitle)
          .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            if (!/abort|cancel/i.test(message)) toast.error(message || "The file couldn't be created.");
          })
          .finally(() => setBusy(false));
      }}
    />
  );
}
