import { test as base, expect, type Page } from "@playwright/test";

/**
 * Shared end-to-end helpers. Run the suite with `npm run test:e2e` (see
 * scripts/e2e.ts): it provides a disposable database schema and a throwaway
 * owner whose random password arrives in E2E_OWNER_PASSWORD.
 */

/** Every test also fails if the browser reports a page error or console error. */
export const test = base.extend<{ browserErrors: string[] }>({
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

export { expect };

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Run the suite with \`npm run test:e2e\`.`);
  return value;
}

export const OWNER = {
  name: required("E2E_OWNER_NAME"),
  email: required("E2E_OWNER_EMAIL"),
  password: required("E2E_OWNER_PASSWORD"),
};

export const COOKIE = "__Host-erp_session"; // production cookie name

export const MODULES = [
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

/** The form's own alert (Next.js also renders a route announcer with role="alert"). */
export function formAlert(page: Page) {
  return page.locator('form [role="alert"]');
}

export async function fillLogin(page: Page, email: string, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function login(page: Page, password = OWNER.password) {
  await page.goto("/login");
  await fillLogin(page, OWNER.email, password);
  await expect(page).toHaveURL(/\/dashboard$/);
}

export async function logoutViaHeader(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** The page title rendered as the header's <h1>. */
export function pageHeading(page: Page, name: string) {
  return page.getByRole("banner").getByRole("heading", { level: 1, name, exact: true });
}

/**
 * T134: completes a pending order's delivery from its page (the payment
 * collection section), with the money received (0 or nothing = no payment).
 */
export async function completeDelivery(page: Page, id: string, input: { amount?: string; method?: string; reference?: string; day?: string } = {}) {
  await page.goto(`/deliveries/${id}/edit`);
  const section = page.getByTestId("payment-collection").filter({ visible: true });
  await expect(section).toBeVisible();
  if (input.day) await section.getByLabel("Delivery date").fill(input.day);
  await section.getByLabel("Payment received").fill(input.amount ?? "0");
  if (input.method) await section.getByLabel("Payment method").selectOption({ label: input.method });
  if (input.reference) await section.getByLabel("Payment reference").fill(input.reference);
  await section.getByTestId("complete-delivery").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Complete delivery" }).click();
  // Back on the order's page (the notice toast removes ?notice=… from the address once shown).
  await expect(page).toHaveURL(new RegExp(`/deliveries/${id}(\\?|$)`), { timeout: 30_000 });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Delivery completed." })).toBeVisible({ timeout: 30_000 });
}
