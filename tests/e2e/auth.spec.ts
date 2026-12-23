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
    for (const [path, label] of MODULES) {
      await sidebar.getByRole("link", { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(pageHeading(page, label)).toBeVisible();
      // The page body (not just the header) rendered for this module.
      const bodyText: Record<string, string> = {
        "/dashboard": "Total Products",
        "/products": "New product",
        "/suppliers": "New supplier",
        "/shops": "New shop",
        "/purchases": "New purchase",
        "/grn": "Receive goods",
        "/inventory": "Adjust stock",
        "/deliveries": "New delivery",
        "/invoices": "New delivery",
        "/payments": "Record shop payment",
        "/expenses": "New expense",
        "/reports": "Profit and loss",
        "/settings": "Save business profile",
      };
      await expect(page.getByRole("main").getByText(bodyText[path] ?? `${label} module coming in a later stage`).first()).toBeVisible();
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
