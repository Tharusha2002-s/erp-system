import type { Browser, Page } from "@playwright/test";
import { formatMoney } from "../../lib/format";
import { calendarDateIn } from "../../lib/time";
import { queryOne, withTestDb } from "./fixtures/db";
import { OWNER, expect, fillLogin, login, test } from "./helpers";

/**
 * Stage 9: payments and financial management. Runs after the delivery spec
 * (file order) with its own shops, invoices, supplier and purchases:
 *
 *   Ruwan Traders: INV-PAY-0001 Rs. 10,000 (3 days ago), INV-PAY-0002 Rs. 2,500 (2 days ago), INV-PAY-0003 Rs. 4,000 (yesterday)
 *   Kamal Stores:  INV-PAY-0004 Rs. 3,000 (yesterday)
 *   Hill Country Foods: PUR-PAY-0001 Rs. 20,000 (received), PUR-PAY-0002 Rs. 5,000 (ordered)
 *
 * Invoices carry batch cost snapshots (Rs. 80 a unit) so profit can be checked.
 */

const v = <T extends { filter(o: { visible: boolean }): T }>(locator: T) => locator.filter({ visible: true });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const rs = (value: string | number) => formatMoney(String(value));
const ids: Record<string, string> = {};
const TODAY = calendarDateIn("Asia/Colombo");
const daysAgo = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

async function row<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
  return (await queryOne<T>(sql, params))!;
}
const invoice = (number: string) =>
  row<{ paid: string; adjusted: string; status: string }>("SELECT paid_amount::text AS paid, adjusted_amount::text AS adjusted, payment_status::text AS status FROM deliveries WHERE invoice_number = $1", [number]);
const cashCount = async () => Number((await row<{ n: string }>("SELECT count(*)::text AS n FROM cashbook_entries")).n);

async function signedIn(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await fillLogin(page, OWNER.email, OWNER.password);
  await expect(page).toHaveURL(/\/dashboard$/);
  return { context, page };
}

/** Fills the payment form: allocations per item number, then amount, method, reference. */
async function fillPayment(page: Page, input: { amount: string; parts: Record<string, string>; method?: string; reference?: string }) {
  for (const [number, amount] of Object.entries(input.parts)) {
    await v(page.getByRole("checkbox", { name: `Pay ${number}` })).check();
    await v(page.getByLabel(`Amount for ${number}`)).fill(amount);
  }
  await v(page.getByLabel("Payment amount")).fill(input.amount);
  if (input.method) await v(page.getByLabel("Payment method")).selectOption({ label: input.method });
  if (input.reference) await v(page.getByLabel("Reference")).fill(input.reference);
}

async function confirmPayment(page: Page) {
  await v(page.getByRole("button", { name: "Review payment" })).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm payment" }).click();
}

async function adjust(page: Page, shopId: string, input: { direction: "Reduce balance" | "Increase balance"; type: string; amount: string; reason: string }) {
  await page.goto(`/payments/adjustments/new?shop=${shopId}`);
  await v(page.getByRole("radio", { name: input.direction })).click();
  await v(page.getByLabel("Adjustment type")).selectOption({ label: input.type });
  await v(page.getByLabel("Adjustment amount")).fill(input.amount);
  await v(page.getByLabel("Reason")).fill(input.reason);
}

test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async () => {
  await withTestDb(async (client) => {
    const one = async (sql: string, params: unknown[] = []) => (await client.query<{ id: string }>(sql, params)).rows[0].id;
    const owner = await one("SELECT id FROM users LIMIT 1");
    const pcs = await one("SELECT id FROM units WHERE symbol = 'pcs'");
    ids.supplier = await one("INSERT INTO suppliers (id, name, updated_at) VALUES (gen_random_uuid(), 'Hill Country Foods', now()) RETURNING id");
    ids.product = await one("INSERT INTO products (id, product_name_en, product_name_si, sku, unit_id, updated_at) VALUES (gen_random_uuid(), 'Tea Dust', 'තේ කුඩු', 'TEAPAY1', $1, now()) RETURNING id", [pcs]);
    const purchase = await one(
      "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), 'PUR-PAY-0000', $1, $2, 16000, 'RECEIVED', 'UNPAID', $3, now()) RETURNING id",
      [ids.supplier, daysAgo(5), owner],
    );
    const line = await one(
      "INSERT INTO purchase_lines (id, purchase_id, line_no, product_id, quantity, received_quantity, unit_cost, recommended_unit_price, line_total, product_name_en_snapshot, unit_name_snapshot) VALUES (gen_random_uuid(), $1, 1, $2, 200, 200, 80, 100, 16000, 'Tea Dust', 'Piece') RETURNING id",
      [purchase, ids.product],
    );
    const batch = await one(
      "INSERT INTO stock_batches (id, batch_number, purchase_line_id, product_id, supplier_id, unit_cost, recommended_unit_price, initial_quantity, remaining_quantity, status, first_received_at, updated_at) VALUES (gen_random_uuid(), 'B-PAY-0001', $1, $2, $3, 80, 100, 200, 5, 'ACTIVE', now() - interval '5 days', now()) RETURNING id",
      [line, ids.product, ids.supplier],
    );
    // This fixture purchase is fully paid so it doesn't affect the supplier tests.
    await client.query("UPDATE purchases SET paid_amount = 16000, payment_status = 'PAID' WHERE id = $1", [purchase]);

    const shop = (name: string, city: string) => one("INSERT INTO shops (id, name, city, updated_at) VALUES (gen_random_uuid(), $1, $2, now()) RETURNING id", [name, city]);
    ids.ruwan = await shop("Ruwan Traders", "Matara");
    ids.kamal = await shop("Kamal Stores", "Kurunegala");
    const deliver = async (number: string, shopId: string, shopName: string, day: string, qty: number) => {
      const id = await one(
        "INSERT INTO deliveries (id, invoice_number, shop_id, delivery_date, shop_name_snapshot, total_amount, shop_potential_profit, cogs_amount, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, now()) RETURNING id",
        [number, shopId, day, shopName, qty * 100, qty * 10, qty * 80, owner],
      );
      await client.query(
        "INSERT INTO delivery_lines (id, delivery_id, line_no, product_id, batch_id, quantity, product_name_en_snapshot, product_name_si_snapshot, invoice_display_name_snapshot, unit_name_snapshot, unit_cost_snapshot, recommended_unit_price_snapshot, distributor_unit_price, shop_retail_unit_price, line_total, line_cost, shop_potential_profit) VALUES (gen_random_uuid(), $1, 1, $2, $3, $4, 'Tea Dust', 'තේ කුඩු', 'තේ කුඩු', 'Piece', 80, 100, 100, 110, $5, $6, $7)",
        [id, ids.product, batch, qty, qty * 100, qty * 80, qty * 10],
      );
      return id;
    };
    ids.inv1 = await deliver("INV-PAY-0001", ids.ruwan, "Ruwan Traders", daysAgo(3), 100);
    ids.inv2 = await deliver("INV-PAY-0002", ids.ruwan, "Ruwan Traders", daysAgo(2), 25);
    ids.inv3 = await deliver("INV-PAY-0003", ids.ruwan, "Ruwan Traders", daysAgo(1), 40);
    ids.inv4 = await deliver("INV-PAY-0004", ids.kamal, "Kamal Stores", daysAgo(1), 30);

    const buy = (number: string, total: number, status: string) =>
      one(
        "INSERT INTO purchases (id, purchase_number, supplier_id, purchase_date, total_amount, status, payment_status, created_by_id, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'UNPAID', $6, now()) RETURNING id",
        [number, ids.supplier, daysAgo(4), total, status, owner],
      );
    ids.pur1 = await buy("PUR-PAY-0001", 20000, "RECEIVED");
    ids.pur2 = await buy("PUR-PAY-0002", 5000, "ORDERED");
  });
});

// ------------------------------------------------------------ shop payments ---

test.describe("shop payments", () => {
  test("shop balances come from the invoices", async ({ page }) => {
    await login(page);
    await page.goto("/payments/receivables?q=Ruwan");
    const ruwan = v(page.getByTestId("receivable-row")).filter({ hasText: "Ruwan Traders" });
    await expect(ruwan.getByTestId("receivable-outstanding")).toHaveText(rs(16500));
    await ruwan.getByRole("link", { name: "Ruwan Traders", exact: true }).click();
    await expect(v(page.getByTestId("account-outstanding"))).toHaveText(rs(16500));
    await expect(v(page.getByTestId("account-open-item"))).toHaveCount(3);
    await expect(v(page.getByTestId("account-open-item")).first()).toContainText("INV-PAY-0001"); // oldest first
  });

  test("two partial payments on one invoice are both kept, and the balance follows", async ({ page }) => {
    await login(page);
    await page.goto(`/payments/collect?shop=${ids.ruwan}`);
    await expect(v(page.getByTestId("pay-item"))).toHaveCount(3);
    const before = await cashCount();
    await fillPayment(page, { amount: "4000", parts: { "INV-PAY-0001": "4000" } });
    await expect(v(page.getByTestId("pay-balance-after"))).toHaveText(rs(12500));
    await confirmPayment(page);
    await expect(toast(page, "Payment recorded.")).toBeVisible();
    await expect(page).toHaveURL(/\/payments\/received\/[0-9a-f-]{36}/);
    ids.pay1 = page.url().match(/received\/([0-9a-f-]{36})/)![1];
    await expect(v(page.getByTestId("payment-shop-balance"))).toHaveText(rs(12500));
    expect(await invoice("INV-PAY-0001")).toEqual({ paid: "4000.00", adjusted: "0.00", status: "PARTIALLY_PAID" });

    await page.goto(`/payments/collect?shop=${ids.ruwan}`);
    await fillPayment(page, { amount: "3000", parts: { "INV-PAY-0001": "3000" }, method: "Bank transfer", reference: "TRX-3000" });
    await confirmPayment(page);
    await expect(toast(page, "Payment recorded.")).toBeVisible();
    ids.pay2 = page.url().match(/received\/([0-9a-f-]{36})/)![1];
    expect(await invoice("INV-PAY-0001")).toEqual({ paid: "7000.00", adjusted: "0.00", status: "PARTIALLY_PAID" }); // 10,000 - 4,000 - 3,000 = 3,000 due
    await page.goto(`/deliveries/${ids.inv1}`);
    await expect(v(page.getByTestId("detail-outstanding"))).toHaveText(rs(3000));
    await expect(v(page.getByTestId("delivery-payments")).getByRole("listitem")).toHaveCount(2); // both payments kept
    expect(await cashCount()).toBe(before + 2);
    const cash = await row<{ n: string; total: string }>(
      "SELECT count(*)::text AS n, sum(e.amount)::text AS total FROM cashbook_entries e JOIN customer_payments p ON p.id = e.customer_payment_id WHERE p.shop_id = $1",
      [ids.ruwan],
    );
    expect(cash).toEqual({ n: "2", total: "7000.00" });
  });

  test("one payment over two invoices, applied oldest first, makes one cashbook entry", async ({ page }) => {
    await login(page);
    await page.goto(`/payments/collect?shop=${ids.ruwan}`);
    const before = await cashCount();
    await v(page.getByLabel("Payment amount")).fill("5500");
    await v(page.getByRole("button", { name: "Apply amount oldest first" })).click();
    await expect(v(page.getByLabel("Amount for INV-PAY-0001"))).toHaveValue("3000.00");
    await expect(v(page.getByLabel("Amount for INV-PAY-0002"))).toHaveValue("2500.00");
    await expect(v(page.getByRole("checkbox", { name: "Pay INV-PAY-0003" }))).not.toBeChecked();
    await v(page.getByLabel("Payment method")).selectOption({ label: "Cheque" });
    await v(page.getByLabel("Reference")).fill("CHQ-551");
    await confirmPayment(page);
    await expect(toast(page, "Payment recorded.")).toBeVisible();
    ids.pay3 = page.url().match(/received\/([0-9a-f-]{36})/)![1];
    await expect(v(page.getByTestId("payment-item"))).toHaveCount(2);
    expect(await invoice("INV-PAY-0001")).toMatchObject({ status: "PAID" });
    expect(await invoice("INV-PAY-0002")).toMatchObject({ paid: "2500.00", status: "PAID" });
    expect(await invoice("INV-PAY-0003")).toMatchObject({ paid: "0.00", status: "UNPAID" });
    expect(await cashCount()).toBe(before + 1); // one entry for the payment, not one per invoice

    // The shop's receipt: amounts it paid and what is still due, nothing internal.
    await page.goto(`/payments/received/${ids.pay3}/receipt`);
    const receipt = v(page.getByTestId("payment-receipt"));
    await expect(receipt.getByTestId("receipt-amount")).toHaveText(rs(5500));
    await expect(receipt.getByTestId("receipt-balance")).toHaveText(rs(4000));
    for (const text of ["Ruwan Traders", "INV-PAY-0001", "INV-PAY-0002", "Cheque", "CHQ-551"]) await expect(receipt).toContainText(text);
    const html = await (await page.request.get(`/payments/received/${ids.pay3}/receipt`)).text();
    for (const secret of ["B-PAY-0001", "cogs", "unitCost", "line_cost", "Gross profit"]) expect(html, secret).not.toContain(secret);
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("complementary")).toBeHidden();
    const pdf = await page.pdf({ format: "A4" });
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/payment-receipt.png`, fullPage: true });
  });

  test("overpayment is refused in the form and on the server", async ({ page }) => {
    await login(page);
    await page.goto(`/payments/collect?shop=${ids.ruwan}`);
    await fillPayment(page, { amount: "4000.01", parts: { "INV-PAY-0003": "4000.01" } });
    await expect(v(page.getByText(`Only ${rs(4000)} outstanding.`))).toBeVisible();
    await v(page.getByRole("button", { name: "Review payment" })).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();

    // A request changed on its way to the server is refused there too.
    await v(page.getByLabel("Amount for INV-PAY-0003")).fill("100");
    await v(page.getByLabel("Payment amount")).fill("100");
    await page.route("**/payments/collect**", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.headers()["next-action"]) return route.continue();
      const body = request.postDataBuffer()!.toString("utf8").replaceAll('"amount":"100"', '"amount":"9000"').replace(/(name="(?:\d+_)?amount"\r\n\r\n)100\r\n/, "$19000\r\n");
      expect(body).toContain('"amount":"9000"');
      return route.continue({ postData: body });
    });
    await confirmPayment(page);
    await expect(v(page.getByText(/INV-PAY-0003 has only Rs\. 4000\.00 outstanding/))).toBeVisible({ timeout: 30_000 });
    expect(await invoice("INV-PAY-0003")).toMatchObject({ paid: "0.00", status: "UNPAID" });
  });

  test("a resubmitted payment is recorded once", async ({ page }) => {
    await login(page);
    await page.goto(`/payments/collect?shop=${ids.kamal}`);
    await fillPayment(page, { amount: "500", parts: { "INV-PAY-0004": "500" } });
    const posted = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]));
    await confirmPayment(page);
    const request = await posted;
    await expect(toast(page, "Payment recorded.")).toBeVisible();
    const replay = await page.request.post(request.url(), { headers: request.headers(), data: request.postDataBuffer()! });
    expect(replay.status()).toBeLessThan(500);
    const n = await row<{ n: string }>("SELECT count(*)::text AS n FROM customer_payments WHERE shop_id = $1", [ids.kamal]);
    expect(n.n).toBe("1");
    expect(await invoice("INV-PAY-0004")).toMatchObject({ paid: "500.00", status: "PARTIALLY_PAID" });
  });
});

// ------------------------------------------------------- balance adjustments ---

test.describe("shop balance adjustments", () => {
  test("a discount reduces the balance on the oldest open invoice, with no cash", async ({ page }) => {
    await login(page);
    const before = await cashCount();
    await adjust(page, ids.ruwan, { direction: "Reduce balance", type: "Discount", amount: "1000", reason: "Agreed year-end discount" });
    await expect(v(page.getByTestId("adjustment-after"))).toHaveText(rs(3000)); // 4,000 -> 3,000
    await expect(v(page.getByTestId("adjustment-plan"))).toContainText("INV-PAY-0003");
    await v(page.getByRole("button", { name: "Review adjustment" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save adjustment" }).click();
    await expect(toast(page, "Balance adjustment saved.")).toBeVisible();
    ids.discount = page.url().match(/adjustments\/([0-9a-f-]{36})/)![1];
    await expect(v(page.getByTestId("adjustment-balance"))).toHaveText(`${rs(4000)} → ${rs(3000)}`);
    expect(await invoice("INV-PAY-0003")).toEqual({ paid: "0.00", adjusted: "1000.00", status: "PARTIALLY_PAID" });
    expect(await cashCount()).toBe(before); // not cash
    const total = await row<{ total: string }>("SELECT total_amount::text AS total FROM deliveries WHERE invoice_number = 'INV-PAY-0003'");
    expect(total.total).toBe("4000.00"); // the invoice itself is never changed
  });

  test("an increase adds a payable item; a write-off reduces; every step keeps before and after", async ({ page }) => {
    await login(page);
    await adjust(page, ids.ruwan, { direction: "Increase balance", type: "Balance correction", amount: "500", reason: "Old balance from paper ledger" });
    await expect(v(page.getByTestId("adjustment-after"))).toHaveText(rs(3500));
    await v(page.getByRole("button", { name: "Review adjustment" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save adjustment" }).click();
    await expect(toast(page, "Balance adjustment saved.")).toBeVisible();
    ids.increase = page.url().match(/adjustments\/([0-9a-f-]{36})/)![1];
    await expect(v(page.getByTestId("increase-outstanding"))).toHaveText(rs(500));

    // The shop can pay the increase like an invoice.
    await page.goto(`/payments/collect?shop=${ids.ruwan}`);
    const number = (await row<{ n: string }>("SELECT adjustment_number AS n FROM shop_balance_adjustments WHERE id = $1", [ids.increase])).n;
    ids.increaseNumber = number;
    await fillPayment(page, { amount: "500", parts: { [number]: "500" } });
    await confirmPayment(page);
    await expect(toast(page, "Payment recorded.")).toBeVisible();

    // Write off 200 as bad debt: 3,000 -> 2,800 on INV-PAY-0003.
    await adjust(page, ids.ruwan, { direction: "Reduce balance", type: "Bad debt write-off", amount: "200", reason: "Damaged goods dispute settled" });
    await expect(v(page.getByTestId("adjustment-after"))).toHaveText(rs(2800));
    await v(page.getByRole("button", { name: "Review adjustment" })).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Save adjustment" }).click();
    await expect(toast(page, "Balance adjustment saved.")).toBeVisible();

    // A reduction can't take the balance below zero (form and server).
    await adjust(page, ids.ruwan, { direction: "Reduce balance", type: "Balance correction", amount: "2800.01", reason: "Too much" });
    await expect(v(page.getByText(/More than the shop owes/))).toBeVisible();

    const history = (
      await withTestDb((c) =>
        c.query<Record<string, string>>(
          "SELECT type::text AS type, direction::text AS direction, amount::text AS amount, balance_before::text AS before, balance_after::text AS after FROM shop_balance_adjustments WHERE shop_id = $1 ORDER BY created_at",
          [ids.ruwan],
        ),
      )
    ).rows;
    expect(history).toEqual([
      { type: "DISCOUNT", direction: "REDUCTION", amount: "1000.00", before: "4000.00", after: "3000.00" },
      { type: "CORRECTION", direction: "INCREASE", amount: "500.00", before: "3000.00", after: "3500.00" },
      { type: "BAD_DEBT_WRITE_OFF", direction: "REDUCTION", amount: "200.00", before: "3000.00", after: "2800.00" },
    ]);
    await page.goto(`/payments/shops/${ids.ruwan}`);
    await expect(v(page.getByTestId("account-outstanding"))).toHaveText(rs(2800));
    await expect(v(page.getByTestId("account-adjustment"))).toHaveCount(3);
    await expect(v(page.getByTestId("account-reductions"))).toHaveText(rs(1200));
    await expect(v(page.getByTestId("account-increases"))).toHaveText(rs(500));
  });

  test("reversing an adjustment adds a linked reversal, once; a paid increase can't be reversed", async ({ browser }) => {
    const [a, b] = await Promise.all([signedIn(browser), signedIn(browser)]);
    for (const { page } of [a, b]) {
      await page.goto(`/payments/adjustments/${ids.discount}`);
      await v(page.getByRole("button", { name: "Reverse adjustment" })).click();
      await page.getByRole("dialog").getByLabel("Reason").fill("Discount was not approved");
    }
    await Promise.all([a, b].map(({ page }) => page.getByRole("dialog").getByRole("button", { name: "Reverse adjustment" }).click()));
    const outcomes = await Promise.all(
      [a.page, b.page].map(async (p) => {
        const done = toast(p, /Adjustment reversed by SBA-/);
        const refused = p.getByRole("dialog").getByText(/already been reversed/);
        await expect(done.or(refused)).toBeVisible({ timeout: 30_000 });
        return (await done.count()) > 0 ? "reversed" : "refused";
      }),
    );
    expect(outcomes.sort()).toEqual(["refused", "reversed"]);
    expect(await invoice("INV-PAY-0003")).toEqual({ paid: "0.00", adjusted: "200.00", status: "PARTIALLY_PAID" }); // only the write-off remains
    const original = await row<Record<string, string>>(
      "SELECT a.amount::text AS amount, a.balance_after::text AS after, r.type::text AS rtype, r.direction::text AS rdir, r.balance_after::text AS rafter FROM shop_balance_adjustments a JOIN shop_balance_adjustments r ON r.reversal_of_id = a.id WHERE a.id = $1",
      [ids.discount],
    );
    expect(original).toEqual({ amount: "1000.00", after: "3000.00", rtype: "REVERSAL", rdir: "INCREASE", rafter: "3800.00" });

    await a.page.goto(`/payments/adjustments/${ids.increase}`);
    await v(a.page.getByRole("button", { name: "Reverse adjustment" })).click();
    await a.page.getByRole("dialog").getByLabel("Reason").fill("Mistake");
    await a.page.getByRole("dialog").getByRole("button", { name: "Reverse adjustment" }).click();
    await expect(a.page.getByRole("dialog").getByText(/Payments or reductions have been applied/)).toBeVisible();
    await Promise.all([a.context.close(), b.context.close()]);
  });

  test("the account statement shows invoices, payments and adjustments to the closing balance", async ({ page }) => {
    await login(page);
    await page.goto(`/payments/shops/${ids.ruwan}/statement?from=${daysAgo(30)}`);
    const st = v(page.getByTestId("statement"));
    await expect(st.getByTestId("statement-opening")).toHaveText(rs(0));
    await expect(st.getByTestId("statement-line")).toHaveCount(3 + 4 + 4); // invoices, payments (4,000 / 3,000 / 5,500 / 500), adjustments incl. reversal
    await expect(st.getByTestId("statement-closing")).toHaveText(rs(3800));
    await page.goto(`/payments/shops/${ids.ruwan}`);
    await expect(v(page.getByTestId("account-outstanding"))).toHaveText(rs(3800));
  });

  test("a delivery with a reduction applied can't be voided until it's reversed", async ({ page }) => {
    await login(page);
    await page.goto(`/deliveries/${ids.inv3}`);
    await expect(v(page.getByText(/A balance reduction .* is applied to this invoice/))).toBeVisible();
    await expect(v(page.getByRole("button", { name: "Void delivery" }))).toHaveCount(0);
  });

  test("payments and adjustments at the same moment stay consistent", async ({ browser }) => {
    const [a, b] = await Promise.all([signedIn(browser), signedIn(browser)]);
    // Kamal owes 2,500. A pays it all while B reduces it by 1,000: only one can succeed.
    await a.page.goto(`/payments/collect?shop=${ids.kamal}`);
    await fillPayment(a.page, { amount: "2500", parts: { "INV-PAY-0004": "2500" } });
    await adjust(b.page, ids.kamal, { direction: "Reduce balance", type: "Discount", amount: "1000", reason: "Competing change" });
    await v(a.page.getByRole("button", { name: "Review payment" })).click();
    await v(b.page.getByRole("button", { name: "Review adjustment" })).click();
    await Promise.all([
      a.page.getByRole("alertdialog").getByRole("button", { name: "Confirm payment" }).click(),
      b.page.getByRole("alertdialog").getByRole("button", { name: "Save adjustment" }).click(),
    ]);
    const paid = toast(a.page, "Payment recorded.").or(v(a.page.getByText(/INV-PAY-0004 has only Rs\./)));
    const adjusted = toast(b.page, "Balance adjustment saved.").or(v(b.page.getByText(/balance changed to|can't take the balance below zero/)).first());
    await expect(paid).toBeVisible({ timeout: 30_000 });
    await expect(adjusted).toBeVisible({ timeout: 30_000 });
    const result = await row<Record<string, string>>(
      `SELECT (SELECT count(*)::text FROM customer_payments WHERE shop_id = $1 AND amount = 2500) AS payments,
              (SELECT count(*)::text FROM shop_balance_adjustments WHERE shop_id = $1) AS adjustments,
              (SELECT (total_amount - paid_amount - adjusted_amount)::text FROM deliveries WHERE invoice_number = 'INV-PAY-0004') AS due`,
      [ids.kamal],
    );
    expect(Number(result.payments) + Number(result.adjustments)).toBe(1);
    expect(["0.00", "1500.00"]).toContain(result.due);
    await Promise.all([a.context.close(), b.context.close()]);
  });

  test("voiding a payment restores the invoice and reverses the cash, once", async ({ page }) => {
    await login(page);
    await page.goto(`/payments/received/${ids.pay2}`);
    await v(page.getByRole("button", { name: "Void payment" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Transfer bounced");
    await page.getByRole("dialog").getByRole("button", { name: "Void payment" }).click();
    await expect(toast(page, /voided\. The invoices it paid are outstanding again/)).toBeVisible();
    await expect(v(page.getByTestId("payment-voided"))).toContainText("Transfer bounced");
    await expect(v(page.getByRole("button", { name: "Void payment" }))).toHaveCount(0);
    expect(await invoice("INV-PAY-0001")).toMatchObject({ paid: "7000.00", status: "PARTIALLY_PAID" }); // 4,000 + 3,000 (from the 5,500)
    const reversal = await row<{ n: string }>(
      "SELECT count(*)::text AS n FROM cashbook_entries r JOIN cashbook_entries o ON o.id = r.reversal_of_id JOIN customer_payments p ON p.id = o.customer_payment_id WHERE p.id = $1 AND r.direction = 'OUT' AND r.amount = 3000",
      [ids.pay2],
    );
    expect(reversal.n).toBe("1");
  });
});

// ------------------------------------------------------- supplier payments ---

test.describe("supplier payments", () => {
  test("full and partial supplier payments settle purchases; GRNs and purchases never pay", async ({ page }) => {
    await login(page);
    await page.goto("/payments/payables?q=Hill");
    await expect(v(page.getByTestId("payable-row")).getByTestId("payable-outstanding")).toHaveText(rs(25000));
    await page.goto(`/payments/pay-supplier?supplier=${ids.supplier}`);
    await fillPayment(page, { amount: "8000", parts: { "PUR-PAY-0001": "8000" } });
    await confirmPayment(page);
    await expect(toast(page, "Supplier payment recorded")).toBeVisible();
    const p1 = page.url().match(/supplier-payments\/([0-9a-f-]{36})/)![1];

    await page.goto(`/payments/pay-supplier?supplier=${ids.supplier}`);
    await fillPayment(page, { amount: "14000", parts: { "PUR-PAY-0001": "12000", "PUR-PAY-0002": "2000" }, method: "Bank transfer", reference: "HNB-77" });
    await confirmPayment(page);
    await expect(toast(page, "Supplier payment recorded")).toBeVisible();
    ids.supPay2 = page.url().match(/supplier-payments\/([0-9a-f-]{36})/)![1];
    const status = await row<Record<string, string>>(
      "SELECT (SELECT payment_status::text FROM purchases WHERE id = $1) AS p1, (SELECT payment_status::text FROM purchases WHERE id = $2) AS p2, (SELECT (total_amount - paid_amount)::text FROM purchases WHERE id = $2) AS due2",
      [ids.pur1, ids.pur2],
    );
    expect(status).toEqual({ p1: "PAID", p2: "PARTIALLY_PAID", due2: "3000.00" });
    await page.goto(`/payments/suppliers/${ids.supplier}`);
    await expect(v(page.getByTestId("supplier-account-outstanding"))).toHaveText(rs(3000));

    await page.goto(`/payments/supplier-payments/${p1}/voucher`);
    const voucher = v(page.getByTestId("supplier-voucher"));
    await expect(voucher.getByTestId("voucher-amount")).toHaveText(rs(8000));
    await expect(voucher).toContainText("PUR-PAY-0001");
    const out = await row<{ n: string }>("SELECT count(*)::text AS n FROM cashbook_entries e JOIN supplier_payments p ON p.id = e.supplier_payment_id WHERE p.supplier_id = $1 AND e.direction = 'OUT'", [ids.supplier]);
    expect(out.n).toBe("2");
  });

  test("a supplier payment can be voided once, making the purchases payable again", async ({ page }) => {
    await login(page);
    await page.goto(`/payments/supplier-payments/${ids.supPay2}`);
    await v(page.getByRole("button", { name: "Void payment" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Wrong supplier account");
    await page.getByRole("dialog").getByRole("button", { name: "Void payment" }).click();
    await expect(toast(page, /voided\. The purchases it paid are payable again/)).toBeVisible();
    const due = await row<{ due: string }>("SELECT sum(total_amount - paid_amount - adjusted_amount)::text AS due FROM purchases WHERE supplier_id = $1 AND status <> 'CANCELLED'", [ids.supplier]);
    expect(due.due).toBe("17000.00"); // 25,000 - 8,000
    await page.goto(`/suppliers/${ids.supplier}`);
    await v(page.getByRole("link", { name: "Account and payment history →" })).click();
    await expect(v(page.getByTestId("supplier-payments-list")).getByRole("listitem")).toHaveCount(2);
  });
});

// --------------------------------------------------------- expenses / cash ---

test.describe("expenses and cashbook", () => {
  test("expenses with categories, filters and a void", async ({ page }) => {
    await login(page);
    await page.goto("/expenses/categories");
    await v(page.getByRole("button", { name: "Add suggested categories" })).click();
    await expect(toast(page, /categories added|already exist/)).toBeVisible();
    await expect(v(page.getByTestId("expense-category")).filter({ hasText: "Fuel" })).toBeVisible();

    const record = async (category: string, amount: string, description: string) => {
      await page.goto("/expenses/new");
      await v(page.getByLabel("Category")).selectOption({ label: category });
      await v(page.getByLabel("Amount")).fill(amount);
      await v(page.getByLabel("Description")).fill(description);
      await v(page.getByRole("button", { name: "Save expense" })).click();
      await expect(toast(page, "Expense recorded")).toBeVisible();
      return page.url().match(/expenses\/([0-9a-f-]{36})/)![1];
    };
    await record("Fuel", "1250.50", "Lorry diesel (Stage 9 test)");
    const rent = await record("Rent", "15000", "Store rent (Stage 9 test)");

    await page.goto(`/expenses/${rent}`);
    await v(page.getByRole("button", { name: "Void expense" })).click();
    await page.getByRole("dialog").getByLabel("Reason").fill("Entered twice");
    await page.getByRole("dialog").getByRole("button", { name: "Void expense" }).click();
    await expect(toast(page, /voided and reversed in the cashbook/)).toBeVisible();

    await page.goto("/expenses?q=Stage 9 test");
    await expect(v(page.getByTestId("expense-row"))).toHaveCount(2);
    await expect(v(page.getByTestId("expenses-sum"))).toContainText(rs(1250.5)); // voided rent not counted
    await page.goto("/expenses?q=Stage 9 test&status=VOIDED");
    await expect(v(page.getByTestId("expense-row"))).toHaveCount(1);
  });

  test("the cashbook has one entry per payment or expense, no adjustments, and a running balance", async ({ page }) => {
    await login(page);
    // Cash in hand at the start (the manual cashbook page was removed in T130; the ledger is kept).
    await withTestDb((c) =>
      c.query(
        "INSERT INTO cashbook_entries (id, entry_date, direction, entry_type, amount, method, description, created_by_id) VALUES (gen_random_uuid(), CURRENT_DATE, 'IN', 'OPENING_BALANCE', 10000, 'CASH', 'Cash in hand at start', (SELECT id FROM users LIMIT 1))",
      ),
    );

    const sql = await row<Record<string, string>>(
      // Money in / out are active entries: a voided payment or expense and its reversal count as neither.
      `SELECT (SELECT COALESCE(sum(amount) FILTER (WHERE direction = 'IN'), 0)::text FROM cashbook_entries e WHERE entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id)) AS money_in,
              (SELECT COALESCE(sum(amount) FILTER (WHERE direction = 'OUT'), 0)::text FROM cashbook_entries e WHERE entry_type <> 'REVERSAL' AND NOT EXISTS (SELECT 1 FROM cashbook_entries r WHERE r.reversal_of_id = e.id)) AS money_out,
              (SELECT COALESCE(sum(CASE WHEN direction = 'IN' THEN amount ELSE -amount END), 0)::text FROM cashbook_entries) AS balance,
              (SELECT count(*)::text FROM (SELECT customer_payment_id FROM cashbook_entries WHERE customer_payment_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1) x) AS duplicates,
              ((SELECT count(*) FROM customer_payments) - (SELECT count(*) FROM cashbook_entries WHERE customer_payment_id IS NOT NULL))::text AS unbooked`,
    );
    expect(sql.duplicates).toBe("0");
    expect(sql.unbooked).toBe("0"); // every payment has exactly one cashbook entry; adjustments have none (checked above)
    // The Cashbook report (all time) shows the same ledger.
    await page.goto(`/reports/view?report=cashbook&period=custom&from=2020-01-01&to=${calendarDateIn("Asia/Colombo")}`);
    await expect(v(page.getByTestId("report-total-in")).first()).toHaveText(rs(sql.money_in));
    await expect(v(page.getByTestId("report-total-out")).first()).toHaveText(rs(sql.money_out));
    await expect(v(page.getByTestId("report-summary-line")).filter({ hasText: "Balance at end" }).first()).toContainText(rs(sql.balance));
    const expenses = await row<{ n: number }>(
      "SELECT count(*)::int AS n FROM cashbook_entries e JOIN expenses x ON x.id = e.expense_id WHERE x.description LIKE '%Stage 9 test%'",
    );
    expect(expenses.n).toBe(2); // one money-out entry per expense, none for anything else
  });
});

// ------------------------------------------------------ overview and reports ---

test.describe("overview and reports", () => {
  test("the financial overview and reports equal the database; collections are not sales", async ({ page }) => {
    await login(page);
    const from = `${TODAY.slice(0, 7)}-01`;
    const sql = await row<Record<string, string>>(
      `WITH s AS (SELECT COALESCE(sum(total_amount), 0) AS sales, COALESCE(sum(cogs_amount), 0) AS cogs FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED' AND delivery_date BETWEEN $1::date AND $2::date),
            adj AS (SELECT
              COALESCE(sum(CASE WHEN a.type = 'DISCOUNT' THEN a.amount WHEN a.type = 'REVERSAL' AND o.type = 'DISCOUNT' THEN -a.amount END), 0) AS discounts,
              COALESCE(sum(CASE WHEN a.type = 'BAD_DEBT_WRITE_OFF' THEN a.amount WHEN a.type = 'REVERSAL' AND o.type = 'BAD_DEBT_WRITE_OFF' THEN -a.amount END), 0) AS bad
              FROM shop_balance_adjustments a LEFT JOIN shop_balance_adjustments o ON o.id = a.reversal_of_id WHERE a.adjustment_date BETWEEN $1::date AND $2::date),
            e AS (SELECT COALESCE(sum(amount), 0) AS expenses FROM expenses WHERE status = 'POSTED' AND expense_date BETWEEN $1::date AND $2::date),
            c AS (SELECT COALESCE(sum(amount), 0) AS collections FROM customer_payments WHERE status = 'POSTED' AND payment_date BETWEEN $1::date AND $2::date)
       SELECT s.sales::text, s.cogs::text, (s.sales - s.cogs)::text AS gross, adj.discounts::text, adj.bad::text, e.expenses::text, c.collections::text,
              (s.sales - s.cogs - adj.discounts - adj.bad - e.expenses)::text AS net
       FROM s, adj, e, c`,
      [from, TODAY],
    );
    await page.goto("/payments");
    await expect(v(page.getByTestId("fin-sales"))).toHaveText(rs(sql.sales));
    await expect(v(page.getByTestId("fin-cogs"))).toHaveText(rs(sql.cogs));
    await expect(v(page.getByTestId("fin-gross"))).toHaveText(rs(sql.gross));
    await expect(v(page.getByTestId("fin-discounts"))).toHaveText(rs(sql.discounts));
    await expect(v(page.getByTestId("fin-bad-debts"))).toHaveText(rs(sql.bad));
    await expect(v(page.getByTestId("fin-expenses"))).toHaveText(rs(sql.expenses));
    await expect(v(page.getByTestId("fin-net"))).toHaveText(rs(sql.net));
    await expect(v(page.getByTestId("fin-r-collections"))).toHaveText(rs(sql.collections));
    // The receivables total is every shop's computed balance.
    const owed = await row<{ total: string }>(
      `SELECT (COALESCE((SELECT sum(total_amount - paid_amount - adjusted_amount) FROM deliveries WHERE status = 'POSTED' AND fulfilment_status = 'DELIVERED'), 0)
             + COALESCE((SELECT sum(amount - paid_amount - adjusted_amount) FROM shop_balance_adjustments a WHERE direction = 'INCREASE' AND type <> 'REVERSAL'
                         AND NOT EXISTS (SELECT 1 FROM shop_balance_adjustments r WHERE r.reversal_of_id = a.id)), 0))::text AS total`,
    );
    await expect(v(page.getByTestId("fin-r-outstanding"))).toHaveText(rs(owed.total));
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/finance-overview.png`, fullPage: true });

    await page.goto("/reports?report=profit-loss");
    const summary = v(page.getByTestId("report-summary"));
    await expect(summary.getByTestId("report-summary-line").filter({ hasText: "Net profit" })).toContainText(rs(sql.net));
    await expect(summary.getByTestId("report-summary-line").filter({ hasText: "Sales (invoiced)" })).toContainText(rs(sql.sales));
    await page.goto("/reports?report=receivables");
    await expect(v(page.getByTestId("report-total-outstanding"))).toHaveText(rs(owed.total));
    await page.goto(`/reports?report=adjustments&shop=${ids.ruwan}`);
    await expect(v(page.getByTestId("report-row"))).toHaveCount(4);
    await page.goto(`/reports?report=gross-profit&from=${daysAgo(3)}`);
    await expect(v(page.getByTestId("report-row")).filter({ hasText: "Tea Dust" })).toContainText(rs(3900)); // (10,000+2,500+4,000+3,000) - 0.8 x that
    await page.goto(`/reports?report=statement&shop=${ids.ruwan}&from=${daysAgo(30)}`);
    await expect(v(page.getByTestId("report-total-balance"))).toHaveText(rs(6800)); // 3,800 + the voided 3,000 payment
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/finance-report.png`, fullPage: true });
  });

  test("finance pages need login and fit on a phone", async ({ page }) => {
    await page.goto("/payments/receivables");
    await expect(page).toHaveURL(/\/login\?next=%2Fpayments%2Freceivables/);
    await login(page);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/payments", "/payments/receivables", `/payments/shops/${ids.ruwan}`, `/payments/collect?shop=${ids.ruwan}`, "/payments/business-balance", "/expenses", "/reports"]) {
      await page.goto(path);
      await expect(page.locator('[aria-busy="true"]').filter({ visible: true })).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});
