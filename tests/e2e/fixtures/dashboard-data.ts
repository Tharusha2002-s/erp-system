import { newTestClient } from "./db";
import { calendarDateIn } from "../../../lib/time";

/**
 * Inserts a small, internally consistent set of business records into the
 * DISPOSABLE e2e schema so the dashboard's figures can be checked against
 * hand-calculated values. Refuses to run against any non-test schema.
 *
 *  Purchase P1 (prev month): Soap 24 x 208.3333 = 5,000.00, paid 2,000 -> owes 3,000
 *  Purchase P2 (today):      Rice 10 x 150.00   = 1,500.00, unpaid    -> owes 1,500
 *  Delivery D1 (today):      Soap 10 x 220 (retail 250) = 2,200.00, COGS 2,083.33, paid 1,000
 *  Delivery D2 (prev month): Soap  4 x 230 (retail 260) =   920.00, COGS   833.33, paid in full
 *  Delivery D3 (today):      Soap  2 x 220, VOIDED (must be ignored everywhere)
 *  Batches: Soap 24 -> 10 remaining (min 20 => low), Rice 10 remaining (min 5 => ok),
 *           Biscuit has no stock (min 10 => out of stock)
 */
export const EXPECTED = {
  products: "3",
  stockValue: "Rs. 3,583.33", // 10 x 208.3333 + 10 x 150 = 3,583.333
  salesMonth: "Rs. 2,200.00", // D1 only (D2 is last month, D3 voided)
  purchasesMonth: "Rs. 1,500.00",
  receivables: "Rs. 1,200.00", // D1: 2,200 - 1,000
  payables: "Rs. 4,500.00", // 3,000 + 1,500
  grossProfit: "Rs. 116.67", // 2,200 - 2,083.33
  netProfit: "Rs. 116.67", // gross profit - discounts 0 - bad debts 0 - expenses 0 (this month)
  collectionsMonth: "Rs. 1,000.00",
  supplierPaymentsMonth: "Rs. 0.00", // the 2,000 was paid last month
  expensesMonth: "Rs. 0.00",
  // Today (the dashboard's Financial overview): D1 only; nothing yesterday (D2 is the 15th of last month).
  salesToday: "Rs. 2,200.00",
  grossProfitToday: "Rs. 116.67", // 2,200 - 2,083.33
  expensesToday: "Rs. 0.00",
  netProfitToday: "Rs. 116.67", // today's profit - today's expenses (no discounts or write-offs)
  cashBalance: "-Rs. 80.00", // +1,000 +920 -2,000
  lowStockCount: "2",
};

/** "YYYY-MM-15" of the month before `today`. */
function previousMonthDay(today: string): string {
  const [year, month] = today.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 2, 15));
  return d.toISOString().slice(0, 10);
}

export const FIXTURE_DATES = (() => {
  const today = calendarDateIn("Asia/Colombo");
  return { today, previous: previousMonthDay(today) };
})();

export async function insertDashboardFixture(): Promise<void> {
  const client = newTestClient(); // e2e schema only, with a connect timeout
  await client.connect();

  const insert = async (table: string, row: Record<string, unknown>): Promise<string> => {
    const columns = Object.keys(row);
    const values = Object.values(row);
    const result = await client.query<{ id: string }>(
      `INSERT INTO "${table}" (id, ${columns.map((c) => `"${c}"`).join(", ")})
       VALUES (gen_random_uuid(), ${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
      values,
    );
    return result.rows[0].id;
  };

  const { today: T, previous: P } = FIXTURE_DATES;
  const now = new Date();
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

  try {
    await client.query("BEGIN");

    const owner = (await client.query<{ id: string }>("SELECT id FROM users LIMIT 1")).rows[0].id;
    const unit = async (symbol: string) =>
      (await client.query<{ id: string }>("SELECT id FROM units WHERE symbol = $1", [symbol])).rows[0].id;
    const pcs = await unit("pcs");
    const kg = await unit("kg");

    const soap = await insert("products", { product_name_en: "Soap", product_name_si: "සබන්", sku: "SOAP001", unit_id: pcs, minimum_stock: 20, updated_at: now });
    const rice = await insert("products", { product_name_en: "Rice", product_name_si: "සහල්", sku: "RICE001", unit_id: kg, minimum_stock: 5, updated_at: now });
    await insert("products", { product_name_en: "Biscuit", product_name_si: "බිස්කට්", sku: "BISC001", unit_id: pcs, minimum_stock: 10, updated_at: now });

    const supplier = await insert("suppliers", { name: "ABC Traders", updated_at: now });
    const lanka = await insert("shops", { name: "Lanka Stores", updated_at: now });
    const galle = await insert("shops", { name: "Galle Mart", updated_at: now });

    // Purchases, lines, batches
    const p1 = await insert("purchases", {
      purchase_number: "PUR-TEST-0001", supplier_id: supplier, purchase_date: P, total_amount: "5000.00",
      paid_amount: "2000.00", payment_status: "PARTIALLY_PAID", status: "RECEIVED", created_by_id: owner, created_at: minutesAgo(60), updated_at: now,
    });
    const p1l = await insert("purchase_lines", {
      purchase_id: p1, line_no: 1, product_id: soap, quantity: 24, received_quantity: 24, unit_cost: "208.3333", recommended_unit_price: "230.00",
      line_total: "5000.00", product_name_en_snapshot: "Soap", product_name_si_snapshot: "සබන්", unit_name_snapshot: "Piece",
    });
    const soapBatch = await insert("stock_batches", {
      batch_number: "B-TEST-0001", purchase_line_id: p1l, product_id: soap, supplier_id: supplier, unit_cost: "208.3333",
      recommended_unit_price: "230.00", initial_quantity: 24, remaining_quantity: 10, status: "ACTIVE", updated_at: now,
    });
    const p2 = await insert("purchases", {
      purchase_number: "PUR-TEST-0002", supplier_id: supplier, purchase_date: T, total_amount: "1500.00",
      payment_status: "UNPAID", status: "RECEIVED", created_by_id: owner, created_at: minutesAgo(30), updated_at: now,
    });
    const p2l = await insert("purchase_lines", {
      purchase_id: p2, line_no: 1, product_id: rice, quantity: 10, received_quantity: 10, unit_cost: "150.0000", recommended_unit_price: "180.00",
      line_total: "1500.00", product_name_en_snapshot: "Rice", product_name_si_snapshot: "සහල්", unit_name_snapshot: "Kilogram",
    });
    await insert("stock_batches", {
      batch_number: "B-TEST-0002", purchase_line_id: p2l, product_id: rice, supplier_id: supplier, unit_cost: "150.0000",
      recommended_unit_price: "180.00", initial_quantity: 10, remaining_quantity: 10, status: "ACTIVE", updated_at: now,
    });

    // Supplier payment for P1 (last month)
    const sp = await insert("supplier_payments", {
      payment_number: "SP-TEST-0001", supplier_id: supplier, payment_date: P, amount: "2000.00", method: "CASH", created_by_id: owner,
    });
    await insert("supplier_payment_allocations", { supplier_payment_id: sp, purchase_id: p1, amount: "2000.00" });
    await insert("cashbook_entries", {
      entry_date: P, direction: "OUT", entry_type: "SUPPLIER_PAYMENT", amount: "2000.00", method: "CASH", supplier_payment_id: sp, created_by_id: owner,
    });

    // Deliveries
    const delivery = async (d: {
      no: string; shop: string; shopName: string; date: string; qty: number; price: string; retail: string;
      total: string; cost: string; shopProfit: string; paid: string; payment: string; voided?: boolean; createdAt: Date;
    }) => {
      const id = await insert("deliveries", {
        invoice_number: d.no, shop_id: d.shop, delivery_date: d.date, shop_name_snapshot: d.shopName,
        total_amount: d.total, shop_potential_profit: d.shopProfit, cogs_amount: d.cost, paid_amount: d.paid,
        payment_status: d.payment, created_by_id: owner, created_at: d.createdAt, updated_at: now,
        ...(d.voided ? { status: "VOIDED", voided_at: now, voided_by_id: owner, void_reason: "Entered by mistake" } : {}),
      });
      await insert("delivery_lines", {
        delivery_id: id, line_no: 1, product_id: soap, batch_id: soapBatch, quantity: d.qty,
        product_name_en_snapshot: "Soap", product_name_si_snapshot: "සබන්", invoice_display_name_snapshot: "සබන්",
        unit_name_snapshot: "Piece", unit_cost_snapshot: "208.3333", recommended_unit_price_snapshot: "230.00",
        distributor_unit_price: d.price, shop_retail_unit_price: d.retail, line_total: d.total, line_cost: d.cost,
        shop_potential_profit: d.shopProfit,
      });
      return id;
    };
    const payment = async (no: string, shop: string, deliveryId: string, date: string, amount: string) => {
      const id = await insert("customer_payments", {
        receipt_number: no, shop_id: shop, payment_date: date, amount, method: "CASH", created_by_id: owner,
      });
      await insert("customer_payment_allocations", { payment_id: id, delivery_id: deliveryId, amount });
      await insert("cashbook_entries", {
        entry_date: date, direction: "IN", entry_type: "CUSTOMER_PAYMENT", amount, method: "CASH", customer_payment_id: id, created_by_id: owner,
      });
    };

    const d2 = await delivery({ no: "INV-TEST-0002", shop: galle, shopName: "Galle Mart", date: P, qty: 4, price: "230.00", retail: "260.00", total: "920.00", cost: "833.33", shopProfit: "120.00", paid: "920.00", payment: "PAID", createdAt: minutesAgo(50) });
    await payment("RCPT-TEST-0002", galle, d2, P, "920.00");
    const d1 = await delivery({ no: "INV-TEST-0001", shop: lanka, shopName: "Lanka Stores", date: T, qty: 10, price: "220.00", retail: "250.00", total: "2200.00", cost: "2083.33", shopProfit: "300.00", paid: "1000.00", payment: "PARTIALLY_PAID", createdAt: minutesAgo(20) });
    await payment("RCPT-TEST-0001", lanka, d1, T, "1000.00");
    await delivery({ no: "INV-TEST-0003", shop: lanka, shopName: "Lanka Stores", date: T, qty: 2, price: "220.00", retail: "250.00", total: "440.00", cost: "416.67", shopProfit: "60.00", paid: "0.00", payment: "UNPAID", voided: true, createdAt: minutesAgo(10) });

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}
