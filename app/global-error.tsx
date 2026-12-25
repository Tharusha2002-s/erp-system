"use client";

/**
 * Last-resort error page (the root layout itself failed). It replaces the
 * whole document, so it carries its own minimal styles and never shows the
 * error's message or stack. Light and dark follow the device.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", colorScheme: "light dark", display: "grid", placeItems: "center", minHeight: "100vh", textAlign: "center", padding: 24 }}>
        <title>Something went wrong · Retail Distribution</title>
        <main role="alert" style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>Something went wrong</h1>
          <p style={{ margin: "0 0 16px", opacity: 0.75, fontSize: 14 }}>The app couldn&apos;t be shown. Nothing was saved or changed by this error.</p>
          <button type="button" onClick={() => retry()} style={{ padding: "10px 16px", borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", fontSize: 14, cursor: "pointer" }}>
            Try again
          </button>
          {digest && <p style={{ marginTop: 16, fontSize: 12, opacity: 0.6 }}>Reference: {digest}</p>}
        </main>
      </body>
    </html>
  );
}
