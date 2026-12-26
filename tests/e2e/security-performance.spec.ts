import type { Page } from "@playwright/test";
import { expect, login, test } from "./helpers";

/**
 * Hardening and speed regressions (owner's security / performance review):
 *  - security headers, including the browser features switched off;
 *  - error and not-found pages never show internals (stack, SQL, paths);
 *  - pages don't jump while loading (Cumulative Layout Shift below 0.1, the
 *    Core Web Vitals "good" limit) and the login page paints its main content
 *    quickly (Largest Contentful Paint below 2.5 s).
 * Read-only: it creates no records.
 */

test.describe.configure({ mode: "serial", timeout: 120_000 });

/** Records layout shifts and the largest contentful paint from the very start of the page. */
async function watchVitals(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __cls: number; __lcp: number };
    w.__cls = 0;
    w.__lcp = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) w.__cls += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      w.__lcp = entries[entries.length - 1].startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  });
}

async function vitals(page: Page) {
  // Let streamed sections (behind Suspense) arrive and settle before reading.
  await page.waitForLoadState("load");
  await page.waitForTimeout(2500);
  const measured = await page.evaluate(() => {
    const w = window as unknown as { __cls: number; __lcp: number };
    return { cls: Math.round(w.__cls * 1000) / 1000, lcp: Math.round(w.__lcp) };
  });
  // Kept in the report (test-results/e2e-results.json) to follow the trend between runs.
  test.info().annotations.push({ type: "vitals", description: `${new URL(page.url()).pathname} CLS ${measured.cls} LCP ${measured.lcp} ms` });
  return measured;
}

test.describe("security hardening", () => {
  test("every response carries the security headers, with unused browser features switched off", async ({ page }) => {
    const headers = (await page.goto("/login"))!.headers();
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["strict-transport-security"]).toMatch(/max-age=\d+; includeSubDomains/);
    for (const directive of ["frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"]) expect(headers["content-security-policy"]).toContain(directive);
    for (const feature of ["microphone=()", "geolocation=()", "payment=()", "usb=()", "serial=()", "hid=()", "bluetooth=()", "browsing-topics=()", "camera=(self)"]) {
      expect(headers["permissions-policy"]).toContain(feature);
    }
    expect(headers["x-powered-by"]).toBeUndefined();
  });

  test("the site can be installed from Chrome: a public manifest and icons, and nothing private in them", async ({ page }) => {
    // Signed out, as Chrome fetches them: no login redirect.
    await page.goto("/login");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    const response = await page.request.get("/manifest.webmanifest", { maxRedirects: 0 });
    expect(response.status()).toBe(200);
    const manifest = (await response.json()) as { name: string; start_url: string; display: string; icons: { src: string; sizes: string; purpose: string }[] };
    expect(manifest).toMatchObject({ name: "Retail Distribution", start_url: "/dashboard", display: "standalone" });
    expect(manifest.icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
    for (const icon of manifest.icons) {
      const image = await page.request.get(icon.src, { maxRedirects: 0 });
      expect(image.status(), icon.src).toBe(200);
      expect(image.headers()["content-type"]).toBe("image/png");
      const png = await image.body();
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes); // the PNG really is that size
    }
    expect(JSON.stringify(manifest)).not.toMatch(/Rs\.|@|password|secret/i);
  });

  test("unknown pages and records show a plain not-found page, never internals", async ({ page, browserErrors }) => {
    await login(page);
    const leaks = async (path: string, html: string) => {
      for (const leak of ["node_modules", "PrismaClient", "prisma.delivery", "SELECT ", "DATABASE_URL"]) expect(html, `${path} must not contain ${leak}`).not.toContain(leak);
      expect(html, `${path} must not contain a stack trace`).not.toMatch(/\n\s+at [\w.$<>]+ \(/);
    };

    // An unknown address: a real 404 with the app's own page.
    const unknown = await page.goto("/this-page-does-not-exist");
    expect(unknown!.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the dashboard" })).toHaveAttribute("href", "/dashboard");
    await leaks("unknown page", await unknown!.text());
    // The browser itself logs every 404 document as "Failed to load resource": expected here.
    const expected = browserErrors.findIndex((e) => /status of 404/.test(e));
    if (expected >= 0) browserErrors.splice(expected, 1);

    // A malformed id and an id that doesn't exist: the same in-app answer (doesn't reveal which).
    for (const path of ["/deliveries/not-a-real-id", "/deliveries/00000000-0000-4000-8000-000000000000"]) {
      const response = await page.goto(path);
      await expect(page.getByText("This record doesn't exist or has been deleted.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Back to dashboard" })).toHaveAttribute("href", "/dashboard");
      await leaks(path, await response!.text());
    }
  });
});

test.describe("loading speed and stability", () => {
  test("the login page paints quickly and doesn't jump", async ({ page }) => {
    await watchVitals(page);
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    const { cls, lcp } = await vitals(page);
    expect(cls, "layout shift on /login").toBeLessThan(0.1);
    expect(lcp, "largest contentful paint on /login (ms)").toBeLessThan(2500);
  });

  for (const path of ["/dashboard", "/deliveries", "/products", "/inventory", "/payments", "/reports"]) {
    test(`${path} doesn't jump while its data streams in`, async ({ page }) => {
      await login(page);
      await watchVitals(page);
      await page.goto(path);
      const { cls } = await vitals(page);
      expect(cls, `layout shift on ${path}`).toBeLessThan(0.1);
    });
  }
});
