import { test as base, expect, type Page } from "@playwright/test";

/** Every test also fails if the browser reports a page error or console error. */
const test = base.extend<{ browserErrors: string[] }>({
  browserErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
      });
      await use(errors);
      expect(errors, "browser errors during the test").toEqual([]);
    },
    { auto: true },
  ],
});

/**
 * Authentication end-to-end tests. Run with `npm run test:e2e` (see
 * scripts/e2e.ts): it provides a disposable database schema and a throwaway
 * owner whose random password arrives in E2E_OWNER_PASSWORD.
 */

const OWNER = {
  name: required("E2E_OWNER_NAME"),
  email: required("E2E_OWNER_EMAIL"),
  password: required("E2E_OWNER_PASSWORD"),
};
const COOKIE = "__Host-erp_session"; // production cookie name

const MODULES = [
  ["/dashboard", "Dashboard"],
  ["/products", "Products"],
  ["/suppliers", "Suppliers"],
  ["/shops", "Shops"],
  ["/purchases", "Purchases"],
  ["/grn", "GRN"],
  ["/inventory", "Inventory"],
  ["/deliveries", "Deliveries"],
  ["/invoices", "Invoices"],
  ["/payments", "Payments"],
  ["/expenses", "Expenses"],
  ["/reports", "Reports"],
  ["/settings", "Settings"],
] as const;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run the suite with \`npm run test:e2e\`.`);
  return value;
}

/** The form's own alert (Next.js also renders a route announcer with role="alert"). */
function formAlert(page: Page) {
  return page.locator('form [role="alert"]');
}

async function fillLogin(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function login(page: Page, password = OWNER.password) {
  await page.goto("/login");
  await fillLogin(page, OWNER.email, password);
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function logoutViaHeader(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

// Tests run in file order on one worker (playwright.config.ts). The password
// change test is last-but-one because later logins would need the new password.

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

    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(page.getByText(`Welcome back, ${OWNER.name}.`)).toBeVisible();
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByTestId("account-email")).toHaveText(OWNER.email);
  });

  test("sidebar reaches every module placeholder", async ({ page }) => {
    await login(page);
    const sidebar = page.getByRole("complementary");
    for (const [path, label] of MODULES) {
      await sidebar.getByRole("link", { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("heading", { level: 1, name: label })).toBeVisible();
      await expect(sidebar.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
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
    await sheet.getByRole("link", { name: "Suppliers" }).click();
    await expect(page).toHaveURL(/\/suppliers$/);
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Suppliers" })).toBeVisible();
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
