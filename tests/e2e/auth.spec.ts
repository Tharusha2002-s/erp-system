import {
  COOKIE,
  MODULES,
  OWNER,
  expect,
  fillLogin,
  formAlert,
  login,
  logoutViaHeader,
  pageHeading,
  test,
} from "./helpers";
import { withTestDb } from "./fixtures/db";
import { hashPassword } from "../../lib/auth/password";

/** Authentication end-to-end tests (see helpers.ts for how the suite runs). */

// Tests run in file order on one worker (playwright.config.ts). The password
// change test restores the original password so later specs can sign in.

test.describe("protected routes (signed out)", () => {
  for (const [path] of [...MODULES, ["/account", "Account"] as const]) {
    test(`${path} redirects to login`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(`/login?next=${encodeURIComponent(path)}`);
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    });
  }

  test("root goes to the dashboard, which requires login", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent("/dashboard")}`);
  });

  test("a forged session cookie is rejected by the server-side check", async ({ page, context }) => {
    await context.addCookies([
      // __Host- cookies must be given as domain + path (not a URL).
      { name: COOKIE, value: "A".repeat(43), domain: "localhost", path: "/", secure: true, httpOnly: true, sameSite: "Lax" },
    ]);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe("login page design", () => {
  test("the generated network is drawn, reacts and regenerates; the page fits a phone", async ({ page }) => {
    await page.goto("/login");
    const canvas = page.getByTestId("login-network");
    await expect(canvas).toBeVisible();
    const painted = () =>
      canvas.evaluate((c: HTMLCanvasElement) => {
        const data = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
        let lit = 0;
        for (let i = 3; i < data.length; i += 16) if (data[i] > 0) lit++;
        return lit;
      });
    await expect.poll(painted).toBeGreaterThan(500);
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.5); // wave of deliveries
    await page.getByRole("button", { name: "Generate a new network picture" }).click();
    await expect.poll(painted).toBeGreaterThan(500);
    await expect(page.getByText("Stock, deliveries and payments in one place.")).toBeVisible();
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/login-desktop.png` });

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.getByLabel("Email")).toBeInViewport();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await expect.poll(painted).toBeGreaterThan(200);
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/login-phone.png` });
  });
});

test.describe("login form", () => {
  test("validates required fields", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Email is required.")).toBeVisible();
    await expect(page.getByText("Password is required.")).toBeVisible();
  });

  test("validates email format", async ({ page }) => {
    await page.goto("/login");
    await fillLogin(page, "not-an-email", "whatever");
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  });

  test("rejects a wrong password with a generic message", async ({ page }) => {
    await page.goto("/login");
    await fillLogin(page, OWNER.email, "definitely-wrong-password");
    await expect(formAlert(page)).toHaveText("Invalid email or password.");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel("Email")).toHaveValue(OWNER.email);
  });

  test("rejects an unknown email with the same message", async ({ page }) => {
    await page.goto("/login");
    await fillLogin(page, "nobody@e2e.test", "some-password-123");
    await expect(formAlert(page)).toHaveText("Invalid email or password.");
  });
});

test.describe("signed in", () => {
  test("login sets a secure session cookie and shows the account", async ({ page, context }) => {
    await login(page);
    const cookie = (await context.cookies()).find((c) => c.name === COOKIE);
    expect(cookie, "session cookie").toBeDefined();
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
    expect(cookie!.value).toMatch(/^[A-Za-z0-9_-]{43}$/);

    await expect(pageHeading(page, "Dashboard")).toBeVisible();
    await expect(page.getByText(new RegExp(`^Good (morning|afternoon|evening), ${OWNER.name.split(" ")[0]}$`))).toBeVisible();
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByTestId("account-email")).toHaveText(OWNER.email);
  });

  test("sidebar reaches every module placeholder", async ({ page }) => {
    await login(page);
    const sidebar = page.getByRole("complementary");
    // The sidebar groups pages (T126): the module's group, then its link.
    const menu: Record<string, [string | null, string]> = {
      "/dashboard": [null, "Dashboard"],
      "/products": ["Products", "All products"],
      "/suppliers": ["Purchasing", "Suppliers"],
      "/shops": ["Shops", "All shops"],
      "/purchases": ["Purchasing", "Purchases"],
      "/grn": ["Purchasing", "Goods received (GRN)"],
      "/inventory": ["Inventory", "Stock overview"],
      "/deliveries": ["Sales", "Delivery history"],
      "/invoices": ["Sales", "Invoices"],
      "/payments": ["Payments", "Payments overview"],
      "/expenses": ["Expenses", "All expenses"],
      "/reports": ["Reports", "Reports overview"],
      "/settings": [null, "Settings"],
    };
    for (const [path, label] of MODULES) {
      const [group, link] = menu[path];
      if (group) {
        const trigger = sidebar.getByRole("button", { name: group, exact: true });
        if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
      }
      await sidebar.getByRole("link", { name: link, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(pageHeading(page, label)).toBeVisible();
      // The page body (not just the header) rendered for this module.
      const bodyText: Record<string, string> = {
        "/dashboard": "Financial overview",
        "/products": "New product",
        "/suppliers": "New supplier",
        "/shops": "New shop",
        "/purchases": "New purchase",
        "/grn": "Receive goods",
        "/inventory": "Adjust stock",
        "/deliveries": "Collect order",
        "/invoices": "Collect order",
        "/payments": "Record shop payment",
        "/expenses": "New expense",
        "/reports": "Profit and loss",
        "/settings": "Save business profile",
      };
      await expect(page.getByRole("main").getByText(bodyText[path] ?? `${label} module coming in a later stage`).first()).toBeVisible();
      await expect(sidebar.getByRole("link", { name: link, exact: true })).toHaveAttribute("aria-current", "page");
    }
  });

  test("visiting /login while signed in goes to the dashboard", async ({ page }) => {
    await login(page);
    await page.goto("/login");
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("returns to the requested page after login", async ({ page }) => {
    await page.goto("/inventory?tab=batches");
    await expect(page).toHaveURL(/\/login\?next=/);
    await fillLogin(page, OWNER.email, OWNER.password);
    await expect(page).toHaveURL(/\/inventory\?tab=batches$/);
  });

  test("ignores off-site redirect targets", async ({ page }) => {
    await page.goto("/login?next=//evil.example/steal");
    await fillLogin(page, OWNER.email, OWNER.password);
    await expect(page).toHaveURL(/localhost:\d+\/dashboard$/);
  });
});

test.describe("mobile layout", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("sidebar collapses into a menu sheet", async ({ page }) => {
    await login(page);
    await expect(page.getByRole("complementary")).toBeHidden();
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Purchasing", exact: true }).click(); // its group (T126)
    await sheet.getByRole("link", { name: "Suppliers" }).click();
    await expect(page).toHaveURL(/\/suppliers$/);
    await expect(sheet).toBeHidden();
    await expect(pageHeading(page, "Suppliers")).toBeVisible();
  });
});

test.describe("logout", () => {
  test("header logout ends the session on the server", async ({ page, context }) => {
    await login(page);
    const before = (await context.cookies()).find((c) => c.name === COOKIE);
    expect(before).toBeDefined();

    await logoutViaHeader(page);
    expect((await context.cookies()).find((c) => c.name === COOKIE)).toBeUndefined();
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);

    // Replaying the old cookie must not work: the session was revoked server-side.
    await context.addCookies([before!]);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("sidebar logout works", async ({ page }) => {
    await login(page);
    await page.getByRole("complementary").getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe("change password", () => {
  const newPassword = `Changed-${OWNER.password}`;

  test("validates and changes the password", async ({ page }) => {
    let restored = false;
    try {
      await login(page);
      await page.goto("/account");

      const submit = () => page.getByRole("button", { name: "Change password" }).click();
      await page.getByLabel("Current password").fill("wrong-current-password");
      await page.getByLabel("New password", { exact: true }).fill(newPassword);
      await page.getByLabel("Confirm new password").fill(newPassword);
      await submit();
      await expect(page.getByText("Current password is incorrect.")).toBeVisible();

      await page.getByLabel("Current password").fill(OWNER.password);
      await page.getByLabel("New password", { exact: true }).fill("short");
      await page.getByLabel("Confirm new password").fill("different");
      await submit();
      await expect(page.getByText("Use at least 12 characters.")).toBeVisible();

      await page.getByLabel("Current password").fill(OWNER.password);
      await page.getByLabel("New password", { exact: true }).fill(newPassword);
      await page.getByLabel("Confirm new password").fill(newPassword);
      await submit();
      await expect(page.locator(`form [role="status"]`)).toContainText("Password changed.");

      await logoutViaHeader(page);
      await fillLogin(page, OWNER.email, OWNER.password);
      await expect(formAlert(page)).toHaveText("Invalid email or password.");
      await fillLogin(page, OWNER.email, newPassword);
      await expect(page).toHaveURL(/\/dashboard$/);

      // Restore the original password for the specs that run after this one.
      await page.goto("/account");
      await page.getByLabel("Current password").fill(newPassword);
      await page.getByLabel("New password", { exact: true }).fill(OWNER.password);
      await page.getByLabel("Confirm new password").fill(OWNER.password);
      await submit();
      await expect(page.locator(`form [role="status"]`)).toContainText("Password changed.");
      restored = true;
    } finally {
      // Safety net: if any step above failed after the change, put the throwaway test
      // owner's password back so the specs after this one can still sign in.
      if (!restored) {
        await withTestDb(async (client) => client.query("UPDATE users SET password_hash = $1 WHERE email = $2", [await hashPassword(OWNER.password), OWNER.email]));
      }
    }
  });
});

test.describe("appearance (dark mode)", () => {
  const background = (page: import("@playwright/test").Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const isDarkColor = (color: string) => {
    // lab / lch (L 0-100), oklab / oklch (L 0-1 or %), or rgb(r, g, b): dark when lightness is low.
    const lightness = /^(ok)?(lab|lch)\(\s*([\d.]+)(%?)/.exec(color);
    if (lightness) {
      const value = Number(lightness[3]);
      return (lightness[1] && !lightness[4] ? value * 100 : value) < 50;
    }
    const [r, g, b] = (color.match(/[\d.]+/g) ?? []).map(Number);
    if ([r, g, b].some((n) => Number.isNaN(n))) throw new Error(`Unknown colour format: ${color}`);
    return (r + g + b) / 3 < 128;
  };

  test("the owner switches to dark mode; it is remembered, applied before paint, and never printed", async ({ page }) => {
    await login(page);
    expect(isDarkColor(await background(page))).toBe(false); // light by default
    const mutedVar = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--muted-foreground").trim());
    const lightMuted = await mutedVar();

    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitemradio", { name: "Dark" }).click();
    await expect(page.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    // The colours ease over 200 ms on a switch (T128), so wait for the background to arrive.
    await expect.poll(async () => isDarkColor(await background(page))).toBe(true);
    expect(await mutedVar()).not.toBe(lightMuted);

    // Remembered, and already dark when the page is first parsed (no white flash).
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => ((window as unknown as { darkAtLoad: boolean }).darkAtLoad = document.documentElement.classList.contains("dark"))));
    await page.reload();
    expect(await page.evaluate(() => (window as unknown as { darkAtLoad: boolean }).darkAtLoad)).toBe(true);
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    if (process.env.E2E_SCREENSHOTS) {
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/dark-dashboard.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/deliveries");
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/dark-phone-deliveries.png` });
      await page.getByRole("button", { name: "Account menu" }).click();
      await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/dark-phone-menu.png` });
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 1280, height: 720 });
    }

    // Paper documents stay black on white, and printing always uses the light colours.
    await page.goto("/reports/view?report=profit-loss");
    const paper = page.getByTestId("finance-report");
    await expect(paper).toBeVisible();
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/dark-report.png` });
    expect(isDarkColor(await paper.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(false);
    expect(await paper.evaluate((el) => getComputedStyle(el).getPropertyValue("--muted-foreground").trim())).toBe(lightMuted); // the light colours inside the paper
    await page.emulateMedia({ media: "print" });
    expect(isDarkColor(await background(page))).toBe(false);
    expect(isDarkColor(await page.evaluate(() => getComputedStyle(document.body).color))).toBe(true); // dark text on paper
    await page.emulateMedia({ media: "screen" });

    // System follows the device, live.
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitemradio", { name: "System" }).click();
    await page.keyboard.press("Escape");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);

    // Back to light.
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitemradio", { name: "Light" }).click();
    await page.keyboard.press("Escape");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("light");
  });
});

test.describe("rate limiting", () => {
  test("blocks an email after 5 failed attempts", async ({ page }) => {
    const target = "brute-force@e2e.test";
    for (let attempt = 1; attempt <= 5; attempt++) {
      // Fresh page per attempt so each identical message really comes from this attempt.
      await page.goto("/login");
      await fillLogin(page, target, `wrong-password-${attempt}`);
      await expect(formAlert(page)).toHaveText("Invalid email or password.");
    }
    await page.goto("/login");
    await fillLogin(page, target, "wrong-password-6");
    await expect(formAlert(page)).toContainText("Too many failed attempts. Try again in 15 minutes.");
  });
});
