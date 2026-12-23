import {
  type AndroidDevice,
  type Page,
  _android as android,
  expect,
  test,
} from "@playwright/test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { formatMoney } from "../../lib/format";
import { runIntegrityChecks } from "../../lib/integrity/checks";
import { queryOne, withTestDb } from "../e2e/fixtures/db";

/**
 * The real Android app (debug APK) on an emulator / USB phone, against the
 * local production build on a disposable test schema (see
 * playwright.android.config.ts). Every business step goes through the app's
 * WebView; the database is checked after each one.
 */

const PKG = "lk.retaildistribution.inventory";
const BASE = "http://localhost:3100"; // inside the device: forwarded to this PC by `adb reverse`
const APK = path.resolve("android/app/build/outputs/apk/debug/app-debug.apk");
const ADB = path.join(
  process.env.ANDROID_HOME ?? `${process.env.LOCALAPPDATA}/Android/Sdk`,
  "platform-tools",
  process.platform === "win32" ? "adb.exe" : "adb",
);
const SHOTS = process.env.E2E_SCREENSHOTS;
const EMAIL = process.env.E2E_OWNER_EMAIL!;
const PASSWORD = process.env.E2E_OWNER_PASSWORD!;
const rs = (value: string | number) => formatMoney(String(value));
const ids: Record<string, string> = {};

let device: AndroidDevice;
const started = Date.now();
const log = (message: string) =>
  console.log(
    `[android +${Math.round((Date.now() - started) / 1000)}s] ${message}`,
  );
/** adb shell with a time limit, so a stuck device command fails clearly instead of hanging the run. */
const sh = async (command: string, ms = 60_000) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      device.shell(command),
      new Promise<never>(
        (_, reject) =>
          (timer = setTimeout(
            () =>
              reject(
                new Error(
                  `adb shell timed out after ${ms / 1000}s: ${command}`,
                ),
              ),
            ms,
          )),
      ),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
let page: Page;
let hideErrorDialogs = "";

const adb = (...args: string[]) => {
  const result = spawnSync(ADB, args, { encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(`adb ${args.join(" ")}: ${result.stderr || result.stdout}`);
  return result.stdout;
};
const currentFocus = async () =>
  (await sh("dumpsys window")).toString().match(/mCurrentFocus=.*$/m)?.[0] ??
  "";
/** The Android screen's UI tree (uiautomator), for native dialogs the WebView doesn't own. */
const screenXml = async () => {
  await sh("uiautomator dump /sdcard/ui.xml");
  return (await sh("cat /sdcard/ui.xml")).toString();
};
/** Taps the native element with exactly this text; returns false if it isn't on screen. */
const tapText = async (text: string, xml?: string) => {
  const ui = xml ?? (await screenXml());
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bounds = new RegExp(
    `text="${escaped}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`,
    "i",
  ).exec(ui);
  if (!bounds) return false;
  await sh(
    `input tap ${(Number(bounds[1]) + Number(bounds[3])) >> 1} ${(Number(bounds[2]) + Number(bounds[4])) >> 1}`,
  );
  return true;
};
/**
 * The focused window. A slow emulator's OWN System UI sometimes shows "isn't
 * responding"; that dialog is not this app, so it is answered "Wait" (found on
 * screen with uiautomator) and the focus read again.
 */
const focusedWindow = async () => {
  let focus = await currentFocus();
  for (
    let i = 0;
    i < 3 && /Not Responding: com\.android\.systemui/.test(focus);
    i++
  ) {
    await sh("uiautomator dump /sdcard/ui.xml");
    const xml = (await sh("cat /sdcard/ui.xml")).toString();
    const bounds =
      /text="Wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(xml);
    if (bounds)
      await sh(
        `input tap ${(Number(bounds[1]) + Number(bounds[3])) >> 1} ${(Number(bounds[2]) + Number(bounds[4])) >> 1}`,
      );
    await new Promise((r) => setTimeout(r, 1500));
    focus = await currentFocus();
  }
  return focus;
};
const key = (code: string) => sh(`input keyevent ${code}`);
const shot = async (name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(
    path.join(SHOTS, `android-${name}.png`),
    await device.screenshot(),
  );
};
const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) =>
  locator.filter({ visible: true });
const toast = (text: string | RegExp) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });
/** Opens a page and waits until the app's back-button handler is attached. */
const go = async (p: string) => {
  await page.goto(`${BASE}${p}`);
  await expect(page.locator("html")).toHaveAttribute(
    "data-native-back",
    "ready",
  );
};

/**
 * (Re)starts the app and attaches to the WebView of THAT process (matched by
 * pid): after a reinstall or force-stop, adb can still list the WebView of the
 * process that was just killed, and attaching to it gives a closed page.
 */
async function launch() {
  log("launching the app");
  // A loaded emulator can be slower than Android's 10 s process-start limit, and
  // Android then kills the starting app ("start timeout"); start it again.
  let pid = "";
  for (let attempt = 0; attempt < 3 && !/^\d+$/.test(pid); attempt++) {
    if (attempt > 0) log(`the app didn't start (attempt ${attempt}); starting it again`);
    await sh(`am start -W -n ${PKG}/.MainActivity`, 90_000);
    for (let i = 0; i < 40 && !/^\d+$/.test(pid); i++) {
      pid = (await sh(`pidof ${PKG}`)).toString().trim();
      if (!/^\d+$/.test(pid)) await new Promise((r) => setTimeout(r, 500));
    }
    // Only a process that is still the same a few seconds later has really started.
    await new Promise((r) => setTimeout(r, 4000));
    if ((await sh(`pidof ${PKG}`)).toString().trim() !== pid) pid = "";
  }
  expect(pid, "the app process is running").toMatch(/^\d+$/);
  const ours = (w: { pkg(): string; pid(): number }) =>
    w.pkg() === PKG && String(w.pid()) === pid;
  const webView =
    device.webViews().find(ours) ??
    (await device.waitForEvent("webview", {
      predicate: ours,
      timeout: 120_000,
    }));
  page = await webView.page();
  await page.waitForLoadState("domcontentloaded");
  log(`attached to the WebView of pid ${pid}: ${page.url()}`);
}

async function signIn() {
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  expect(
    existsSync(APK),
    "build the debug APK first: npm run android:debug",
  ).toBe(true);
  const [first] = await android.devices();
  expect(
    first,
    "start an emulator or connect a phone (adb devices)",
  ).toBeTruthy();
  device = first;
  adb("reverse", `tcp:3100`, `tcp:3100`);
  // A headless emulator renders on the CPU and its own System UI can report
  // "not responding" under load; hide such system dialogs for the test run.
  hideErrorDialogs = (await sh("settings get global hide_error_dialogs"))
    .toString()
    .trim();
  await sh("settings put global hide_error_dialogs 1");
  await device.installApk(APK);
  await sh(`pm clear ${PKG}`); // fresh install state: no cookies

  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) =>
      (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const kg = await one("SELECT id FROM units WHERE symbol = 'kg'");
    ids.supplier = await one(
      "INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'App Supplier', now()) RETURNING id",
    );
    ids.product = await one(
      "INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, minimum_stock, updated_at) VALUES (gen_random_uuid(), 'App Rice', 'සහල්', 'APP-RICE', $1, 5, now()) RETURNING id",
      [kg],
    );
    ids.shop = await one(
      "INSERT INTO shops (id, name, owner_name, phone, city, updated_at) VALUES (gen_random_uuid(), 'App Shop', 'Nimal', '077 000 1111', 'Kandy', now()) RETURNING id",
    );
    await one(
      "INSERT INTO expense_categories (id, name, updated_at) VALUES (gen_random_uuid(), 'App Transport', now()) RETURNING id",
    );
  });
});

test.afterAll(async () => {
  spawnSync(ADB, ["reverse", "--remove", "tcp:3100"]);
  if (device)
    await sh(
      hideErrorDialogs && hideErrorDialogs !== "null"
        ? `settings put global hide_error_dialogs ${hideErrorDialogs}`
        : "settings delete global hide_error_dialogs",
    );
  await device?.close();
});

// One test with steps: the app's WebView page must live across the whole
// workflow, and Playwright closes pages created by a test when that test ends.
test("the Android app, end to end", async () => {
  test.setTimeout(25 * 60_000);
  await test.step("installs and launches: name, version, splash, native bridge, safe areas", async () => {
    log(
      "installs and launches: name, version, splash, native bridge, safe areas",
    );
    const info = (await sh(`dumpsys package ${PKG}`)).toString();
    expect(info).toContain("versionName=1.0.0");
    expect(info).toMatch(/minSdk=26/);
    await launch();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: /sign in/i })).toBeVisible();
    expect(
      await page.evaluate(() =>
        (
          window as unknown as { Capacitor?: { isNativePlatform(): boolean } }
        ).Capacitor?.isNativePlatform(),
      ),
    ).toBe(true);
    await expect(page.locator("html")).toHaveAttribute(
      "data-native-app",
      "android",
    );
    expect(await page.evaluate(() => navigator.userAgent)).toContain(
      "RetailDistributionApp",
    );
    expect(await focusedWindow()).toContain(PKG);
    await shot("01-login");
  });

  await test.step("login, wrong password, session survives closing the app, protected pages", async () => {
    log(
      "login, wrong password, session survives closing the app, protected pages",
    );
    await page.getByLabel("Email").fill(EMAIL);
    await page
      .getByLabel("Password", { exact: true })
      .fill("wrong-password-123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator('form [role="alert"]')).toBeVisible();
    await signIn();
    // The status bar area belongs to the header (edge-to-edge with safe-area padding).
    const header = await page
      .locator("header")
      .first()
      .evaluate((el) => ({
        top: el.getBoundingClientRect().top,
        padding: parseFloat(getComputedStyle(el).paddingTop),
      }));
    expect(header.top).toBe(0);
    expect(header.padding).toBeGreaterThan(0);
    await shot("02-dashboard");

    // Leave the app (cookie saved on pause), kill it, open it again: still signed in.
    await key("KEYCODE_HOME");
    await new Promise((r) => setTimeout(r, 1500));
    await sh(`am force-stop ${PKG}`);
    await new Promise((r) => setTimeout(r, 1500));
    await launch();
    await expect(page).toHaveURL(/\/dashboard$/);
    const cookie = await queryOne<{ n: string }>(
      "SELECT count(*)::text AS n FROM sessions WHERE revoked_at IS NULL",
    );
    expect(Number(cookie!.n)).toBeGreaterThan(0);
  });

  await test.step("products: search in English and Sinhala, photo from the phone, camera option", async () => {
    log(
      "products: search in English and Sinhala, photo from the phone, camera option",
    );
    await go("/products?q=App%20Rice");
    await expect(
      v(page.getByRole("link", { name: /App Rice/ })).first(),
    ).toBeVisible();
    await go(`/products?q=${encodeURIComponent("සහල්")}`);
    await expect(v(page.getByText("සහල්")).first()).toBeVisible();

    await go(`/products/${ids.product}/edit`);
    await expect(
      page.getByRole("button", { name: "Take photo" }),
    ).toBeVisible(); // touch screen
    // "Take photo" opens the phone's camera app (no app permission needed); Back cancels it.
    await page.getByRole("button", { name: "Take photo" }).click();
    await expect.poll(focusedWindow, { timeout: 30_000 }).toMatch(/camera/i);
    await shot("03a-camera");
    await key("KEYCODE_BACK");
    await expect.poll(focusedWindow, { timeout: 30_000 }).toContain(PKG);
    const permissions = (await sh(`dumpsys package ${PKG}`)).toString();
    expect(permissions).not.toContain("android.permission.CAMERA");
    // A 2x2 PNG, as the photo picker would return it.
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
      "base64",
    );
    await page
      .locator('input[type="file"][name="image"]')
      .setInputFiles({ name: "rice.png", mimeType: "image/png", buffer: png });
    await page.getByRole("button", { name: /^Save/ }).click();
    await expect(page).toHaveURL(
      new RegExp(`/products/${ids.product}(\\?|$)`),
      { timeout: 60_000 },
    );
    const image = await queryOne<{ url: string | null; id: string | null }>(
      "SELECT image_url AS url, cloudinary_public_id AS id FROM products WHERE id = $1",
      [ids.product],
    );
    expect(image?.url).toMatch(/^https:\/\/res\.cloudinary\.com\//);
    expect(image?.id).toContain("e2e-tests/");
  });

  await test.step("purchase and GRN: only the accepted quantity becomes stock", async () => {
    log("purchase and GRN: only the accepted quantity becomes stock");
    await go("/purchases/new");
    await page
      .getByRole("combobox", { name: "Supplier", exact: true })
      .selectOption({ label: "App Supplier" });
    await page
      .getByRole("combobox", { name: "Search products to add" })
      .fill("App Rice");
    await page.getByRole("option", { name: /^App Rice/ }).click();
    const line = page
      .getByTestId("purchase-line")
      .filter({ hasText: /\d+\. App Rice/ });
    await line.getByLabel(/^Quantity/).fill("50");
    await line.getByLabel("Buying price / unit").fill("200");
    await line.getByLabel("Recommended selling price").fill("260");
    await page.getByRole("button", { name: "Place order" }).click();
    await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}/);
    ids.purchase = page.url().match(/purchases\/([0-9a-f-]{36})/)![1];

    await go(`/grn/new?purchase=${ids.purchase}`);
    const grn = page
      .getByTestId("grn-line")
      .filter({ hasText: /\d+\. App Rice/ });
    await grn.getByLabel("Received now").fill("50");
    await grn.getByLabel("Damaged").fill("2");
    await expect(grn.getByTestId("grn-accepted")).toHaveText("48 kg");
    await page.getByRole("button", { name: "Confirm GRN" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Confirm GRN" })
      .click();
    await expect(page).toHaveURL(/\/grn\/[0-9a-f-]{36}/, { timeout: 60_000 });
    const batch = await queryOne<{ number: string; remaining: string }>(
      "SELECT batch_number AS number, remaining_quantity::text AS remaining FROM stock_batches WHERE product_id = $1",
      [ids.product],
    );
    expect(batch?.remaining).toBe("48.000");
    ids.batch = batch!.number;
    await shot("03-grn");
  });

  await test.step("delivery with manual batch choice, Sinhala invoice without internal figures, Android print screen", async () => {
    log(
      "delivery with manual batch choice, Sinhala invoice without internal figures, Android print screen",
    );
    await go("/deliveries/new");
    await page.getByRole("combobox", { name: "Search shops" }).fill("App Shop");
    await page
      .getByRole("option", { name: /App Shop/ })
      .first()
      .click();
    await page
      .getByRole("combobox", { name: "Search products to deliver" })
      .fill("App Rice");
    await page
      .getByRole("option", { name: /App Rice/ })
      .first()
      .click();
    const group = page
      .getByTestId("delivery-product")
      .filter({ hasText: "App Rice" });
    const batch = group
      .getByTestId("delivery-batch")
      .filter({ hasText: ids.batch });
    await batch
      .getByRole("checkbox", {
        name: new RegExp(`Deliver from batch ${ids.batch}\\b`),
      })
      .check();
    await batch.getByLabel(/^Quantity/).fill("10");
    await batch.getByLabel("Your price / unit").fill("300");
    await batch.getByLabel("Shop retail price / unit").fill("340");
    await shot("04-delivery-form");
    await page.getByRole("button", { name: "Review delivery" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Confirm delivery" })
      .click();
    await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}/, {
      timeout: 60_000,
    });
    ids.delivery = page.url().match(/deliveries\/([0-9a-f-]{36})/)![1];
    const inv = await queryOne<{ number: string; total: string; cogs: string }>(
      "SELECT invoice_number AS number, total_amount::text AS total, cogs_amount::text AS cogs FROM deliveries WHERE id = $1",
      [ids.delivery],
    );
    expect(inv).toMatchObject({ total: "3000.00", cogs: "2000.00" }); // 10 x 300; cost 10 x 200 from the batch
    ids.invoice = inv!.number;

    await go(`/deliveries/${ids.delivery}/invoice`);
    await expect(v(page.getByText("සහල්")).first()).toBeVisible();
    const text = await page.locator("main").innerText();
    for (const secret of ["Buying", "COGS", "Gross profit", ids.batch])
      expect(text, secret).not.toContain(secret);
    await shot("05-invoice");
    await v(page.getByRole("button", { name: "Print / PDF" }))
      .first()
      .click();
    await expect
      .poll(focusedWindow, { timeout: 20_000 })
      .toMatch(/printspooler|PrintActivity/i);
    // Wait for the print screen's own controls (destination / paper) and the preview to draw.

    await expect
      .poll(
        async () =>
          /Save as PDF|Paper size|Copies|Select a printer/i.test(
            await screenXml(),
          ),
        { timeout: 45_000 },
      )
      .toBe(true);

    await new Promise((r) => setTimeout(r, 4000));

    await shot("06-android-print");
    await key("KEYCODE_BACK");
    await expect.poll(focusedWindow, { timeout: 20_000 }).toContain(PKG);
  });

  await test.step("shop payment, balance adjustment, supplier payment and expense", async () => {
    log("shop payment, balance adjustment, supplier payment and expense");
    await go(`/payments/collect?shop=${ids.shop}`);
    await page.getByRole("checkbox", { name: `Pay ${ids.invoice}` }).check();
    await page.getByLabel(`Amount for ${ids.invoice}`).fill("1000");
    await page.getByLabel("Payment amount").fill("1000");
    await page.getByRole("button", { name: "Review payment" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Confirm payment" })
      .click();
    await expect(toast("Payment recorded.")).toBeVisible();

    await go(`/payments/adjustments/new?shop=${ids.shop}`);
    await page.getByRole("radio", { name: "Reduce balance" }).click();
    await page
      .getByLabel("Adjustment type")
      .selectOption({ label: "Discount" });
    await page.getByLabel("Adjustment amount").fill("500");
    await page.getByLabel("Reason").fill("Opening discount (app test)");
    await expect(page.getByTestId("adjustment-after")).toHaveText(rs(1500)); // 3,000 - 1,000 paid - 500
    await page.getByRole("button", { name: "Review adjustment" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Save adjustment" })
      .click();
    await expect(toast("Balance adjustment saved.")).toBeVisible();

    const purchase = await queryOne<{ number: string }>(
      "SELECT purchase_number AS number FROM purchases WHERE id = $1",
      [ids.purchase],
    );
    await go(`/payments/pay-supplier?supplier=${ids.supplier}`);
    await page
      .getByRole("checkbox", { name: `Pay ${purchase!.number}` })
      .check();
    await page.getByLabel(`Amount for ${purchase!.number}`).fill("4000");
    await page.getByLabel("Payment amount").fill("4000");
    await page.getByRole("button", { name: "Review payment" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Confirm payment" })
      .click();
    await expect(toast("Supplier payment recorded")).toBeVisible();

    await go("/expenses/new");
    await page.getByLabel("Category").selectOption({ label: "App Transport" });
    await page.getByLabel("Amount").fill("750");
    await page.getByLabel("Description").fill("Lorry hire (app test)");
    await page.getByRole("button", { name: "Save expense" }).click();
    await expect(toast("Expense recorded")).toBeVisible();

    const sql = await queryOne<Record<string, string>>(
      `SELECT (SELECT (total_amount - paid_amount - adjusted_amount)::text FROM deliveries WHERE id = $1) AS shop_owes,
              (SELECT count(*)::text FROM cashbook_entries) AS cash_entries,
              (SELECT (total_amount - paid_amount)::text FROM purchases WHERE id = $2) AS we_owe`,
      [ids.delivery, ids.purchase],
    );
    expect(sql).toEqual({
      shop_owes: "1500.00",
      cash_entries: "3",
      we_owe: "6000.00",
    }); // the discount is not cash
  });

  await test.step("reports and a CSV export through the Android share sheet", async () => {
    log("reports and a CSV export through the Android share sheet");
    await go("/reports?period=today");
    await expect(v(page.getByTestId("kpi-sales-value"))).toHaveText(rs(3000));
    await go("/reports/view?report=sales-lines&period=today");
    await expect(
      v(page.getByTestId("report-row")).filter({ hasText: "App Rice" }),
    ).toBeVisible();
    await shot("07-report");
    await v(page.getByTestId("csv-export")).first().click();
    await expect
      .poll(focusedWindow, { timeout: 30_000 })
      .toMatch(/chooser|resolver|IntentResolver/i);
    const files = (await sh(`run-as ${PKG} ls -R cache/exports`)).toString();
    expect(files).toMatch(
      /^sales-detail-invoice-lines_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/m,
    ); // clean name, no prefix
    const csv = (
      await sh(`run-as ${PKG} sh -c 'cat cache/exports/*/sales-detail*.csv'`)
    ).toString("utf8");
    expect(csv).toContain("App Rice");
    expect(csv).toContain("සහල්");
    await new Promise((r) => setTimeout(r, 2500)); // let the sheet finish sliding in

    await shot("08-share-sheet");
    await key("KEYCODE_BACK");
    await expect.poll(focusedWindow, { timeout: 20_000 }).toContain(PKG);
  });

  await test.step("Android back button: dialogs, unsaved forms, history, never closes by surprise", async () => {
    log(
      "Android back button: dialogs, unsaved forms, history, never closes by surprise",
    );
    // Back goes to the previous page.
    await go("/deliveries");
    await v(page.getByRole("link", { name: ids.invoice }))
      .first()
      .click();
    await expect(page).toHaveURL(/\/deliveries\/[0-9a-f-]{36}/);
    await key("KEYCODE_BACK");
    await expect(page).toHaveURL(/\/deliveries$/);

    // An open menu closes first; the page stays.
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await key("KEYCODE_BACK");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page).toHaveURL(/\/deliveries$/);

    // A form with typed input asks before leaving; "Cancel" keeps the page.
    await go("/expenses/new");
    await page.getByLabel("Description").fill("half-typed");
    // The app shows Android's own dialog (Capacitor renders confirm() natively): answer it like a person.
    await key("KEYCODE_BACK");
    await expect
      .poll(async () => (await screenXml()).includes("has not been saved"), {
        timeout: 20_000,
      })
      .toBe(true);
    expect(await tapText("Cancel")).toBe(true);
    await expect
      .poll(async () => (await screenXml()).includes("has not been saved"), {
        timeout: 20_000,
      })
      .toBe(false);
    await expect(page).toHaveURL(/\/expenses\/new$/);
    await expect(page.getByLabel("Description")).toHaveValue("half-typed");

    // On the dashboard the first back only warns; the app stays open.
    await go("/dashboard");
    // The hint lasts the 2 s "press again" window, and adb takes ~1 s to deliver a
    // key, so start watching before pressing.
    const hint = expect(toast("Press back again to leave the app")).toBeVisible(
      { timeout: 15_000 },
    );
    await key("KEYCODE_BACK");
    await hint;
    expect(await focusedWindow()).toContain(PKG);
  });

  await test.step("no connection: a clear error screen, and the app comes back with Try again", async () => {
    log(
      "no connection: a clear error screen, and the app comes back with Try again",
    );
    spawnSync(ADB, ["reverse", "--remove", "tcp:3100"]);
    await page.evaluate(() => window.location.reload()).catch(() => undefined);
    await expect(
      page.getByRole("heading", { name: /Can't open|No internet/ }),
    ).toBeVisible();
    await expect(
      page.getByText("Nothing is saved on this phone"),
    ).toBeVisible();
    await shot("09-offline");
    adb("reverse", "tcp:3100", "tcp:3100");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page).toHaveURL(/localhost:3100\/(dashboard|login)/);
  });

  await test.step("logout, then protected pages need the login again; all app data reconciles", async () => {
    log(
      "logout, then protected pages need the login again; all app data reconciles",
    );
    await go("/dashboard");
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await go("/payments");
    await expect(page).toHaveURL(/\/login\?next=%2Fpayments/);

    const results = await withTestDb((client) =>
      runIntegrityChecks((sql) => client.query(sql)),
    );
    expect(
      results
        .filter((r) => r.violations.length > 0)
        .map((r) => ({ id: r.check.id, rows: r.violations })),
    ).toEqual([]);
  });
});
