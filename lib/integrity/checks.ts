/**
 * Data integrity checks (Stage 11 audit). Each check is one read-only query
 * that returns the rows BREAKING a rule, so an empty result means the rule
 * holds. They recompute every cached quantity and amount from the underlying
 * records (stock movements, GRN lines, allocations, cashbook entries).
 *
 * Table names are unqualified: the runner sets search_path to the schema to
 * check. Run with `npm run db:integrity` (read-only transaction) or from the
 * e2e suite (tests/e2e/zz-integrity.spec.ts) over everything the suite created.
 */

export type IntegrityCheck = { id: string; area: "stock" | "sales" | "receivables" | "purchases" | "cash" | "business balance" | "orders"; rule: string; sql: string };

/** Reductions still in force: not a reversal themselves and not reversed. */
const ACTIVE_REDUCTIONS = `
  SELECT a.id FROM shop_balance_adjustments a
  WHERE a.direction = 'REDUCTION' AND a.type <> 'REVERSAL'
    AND NOT EXISTS (SELECT 1 FROM shop_balance_adjustments r WHERE r.reversal_of_id = a.id)`;

export const INTEGRITY_CHECKS: IntegrityCheck[] = [
  // ------------------------------------------------------------------ stock
  {
    id: "S1",
    area: "stock",
    rule: "Each batch's remaining quantity equals the sum of its stock movements",
    sql: `SELECT b.batch_number, b.remaining_quantity::text AS remaining, COALESCE(m.total, 0)::text AS ledger
          FROM stock_batches b LEFT JOIN (SELECT batch_id, SUM(quantity_change) AS total FROM stock_movements GROUP BY batch_id) m ON m.batch_id = b.id
          WHERE b.remaining_quantity <> COALESCE(m.total, 0)`,
  },
  {
    id: "S2",
    area: "stock",
    rule: "A batch's received quantity equals the ACCEPTED quantity of its confirmed GRN lines (damaged and rejected never become stock)",
    sql: `SELECT b.batch_number, b.initial_quantity::text AS initial, COALESCE(SUM(gl.quantity_accepted) FILTER (WHERE g.status = 'CONFIRMED'), 0)::text AS accepted
          FROM stock_batches b LEFT JOIN grn_lines gl ON gl.batch_id = b.id LEFT JOIN goods_received_notes g ON g.id = gl.grn_id
          GROUP BY b.id HAVING b.initial_quantity <> COALESCE(SUM(gl.quantity_accepted) FILTER (WHERE g.status = 'CONFIRMED'), 0)`,
  },
  {
    id: "S3",
    area: "stock",
    rule: "GRN stock movements: a confirmed GRN line adds exactly its accepted quantity; a voided one adds it and takes it back; a draft moves nothing",
    sql: `SELECT * FROM (
            SELECT g.grn_number, gl.line_no, g.status::text AS status, gl.quantity_accepted AS accepted,
                   COALESCE(SUM(m.quantity_change) FILTER (WHERE m.movement_type = 'GRN_RECEIPT'), 0) AS received,
                   COALESCE(SUM(m.quantity_change) FILTER (WHERE m.movement_type = 'GRN_REVERSAL'), 0) AS reversed
            FROM grn_lines gl JOIN goods_received_notes g ON g.id = gl.grn_id LEFT JOIN stock_movements m ON m.grn_line_id = gl.id
            GROUP BY g.grn_number, gl.line_no, g.status, gl.quantity_accepted) x
          WHERE (CASE status WHEN 'DRAFT' THEN received = 0 AND reversed = 0
                             WHEN 'CONFIRMED' THEN received = accepted AND reversed = 0
                             ELSE received = accepted AND reversed = -accepted END) IS NOT TRUE`,
  },
  {
    id: "S4",
    area: "stock",
    rule: "Each delivery line moves stock only in its own batch: a delivered invoice's current line has taken its quantity; a line replaced by an edit, voided, or of an order waiting for delivery (which only reserves it, T135) holds none",
    sql: `SELECT * FROM (
            SELECT d.invoice_number, l.line_no, d.status::text AS status, d.fulfilment_status::text AS fulfilment, l.quantity, (l.replaced_at IS NOT NULL) AS replaced,
                   COALESCE(SUM(m.quantity_change) FILTER (WHERE m.movement_type IN ('DELIVERY_OUT', 'DELIVERY_REVERSAL') AND m.batch_id = l.batch_id), 0) AS net,
                   COUNT(m.id) FILTER (WHERE m.batch_id <> l.batch_id) AS other_batch
            FROM delivery_lines l JOIN deliveries d ON d.id = l.delivery_id LEFT JOIN stock_movements m ON m.delivery_line_id = l.id
            GROUP BY d.invoice_number, l.line_no, d.status, d.fulfilment_status, l.quantity, l.replaced_at) x
          WHERE other_batch > 0 OR net <> (CASE WHEN status = 'POSTED' AND fulfilment = 'DELIVERED' AND NOT replaced THEN -quantity ELSE 0 END)`,
  },
  {
    id: "S5",
    area: "stock",
    rule: "Movements and delivery lines belong to the same product as their batch",
    sql: `SELECT 'movement' AS kind, m.id::text AS id FROM stock_movements m JOIN stock_batches b ON b.id = m.batch_id WHERE m.product_id <> b.product_id
          UNION ALL
          SELECT 'delivery line', l.id::text FROM delivery_lines l JOIN stock_batches b ON b.id = l.batch_id WHERE l.product_id <> b.product_id`,
  },
  {
    id: "S6",
    area: "stock",
    rule: "Orders waiting for delivery never reserve more of a batch than it holds (T135)",
    sql: `SELECT b.batch_number, b.remaining_quantity::text AS remaining, r.reserved::text AS reserved
          FROM stock_batches b
          JOIN (SELECT l.batch_id, SUM(l.quantity) AS reserved FROM delivery_lines l JOIN deliveries d ON d.id = l.delivery_id
                WHERE l.replaced_at IS NULL AND d.status = 'POSTED' AND d.fulfilment_status = 'PENDING_DELIVERY' GROUP BY l.batch_id) r ON r.batch_id = b.id
          WHERE r.reserved > b.remaining_quantity`,
  },
  // ------------------------------------------------------------------ sales
  {
    id: "D1",
    area: "sales",
    rule: "Invoice total, cost of goods and shop margin equal the sum of their current lines (an edited invoice: its latest revision)",
    sql: `SELECT d.invoice_number, d.total_amount::text AS total, SUM(l.line_total)::text AS lines_total, d.cogs_amount::text AS cogs, SUM(l.line_cost)::text AS lines_cost
          FROM deliveries d JOIN delivery_lines l ON l.delivery_id = d.id AND l.replaced_at IS NULL GROUP BY d.id
          HAVING d.total_amount <> SUM(l.line_total) OR d.cogs_amount <> SUM(l.line_cost) OR d.shop_potential_profit <> SUM(l.shop_potential_profit)`,
  },
  {
    id: "D2",
    area: "sales",
    rule: "Each delivered line's cost snapshot is its batch's exact buying price (never an average)",
    sql: `SELECT d.invoice_number, l.line_no, l.unit_cost_snapshot::text AS snapshot, b.unit_cost::text AS batch_cost
          FROM delivery_lines l JOIN deliveries d ON d.id = l.delivery_id JOIN stock_batches b ON b.id = l.batch_id
          WHERE l.unit_cost_snapshot <> b.unit_cost`,
  },
  {
    id: "D3",
    area: "sales",
    rule: "A voided invoice carries no payments or reductions",
    sql: `SELECT invoice_number, paid_amount::text AS paid, adjusted_amount::text AS adjusted FROM deliveries WHERE status = 'VOIDED' AND (paid_amount <> 0 OR adjusted_amount <> 0)`,
  },
  {
    id: "D4",
    area: "sales",
    rule: "An invoice's current lines are exactly those of its latest revision; every earlier revision's line is marked replaced",
    sql: `SELECT d.invoice_number, l.line_no, l.revision, d.revision AS invoice_revision, (l.replaced_at IS NOT NULL) AS replaced
          FROM delivery_lines l JOIN deliveries d ON d.id = l.delivery_id
          WHERE (l.replaced_at IS NULL) <> (l.revision = d.revision) OR l.revision > d.revision`,
  },
  // ------------------------------------------------------------ receivables
  {
    id: "R1",
    area: "receivables",
    rule: "An invoice's paid amount equals the allocations of its posted (not voided) shop payments",
    sql: `SELECT d.invoice_number, d.paid_amount::text AS paid, COALESCE(SUM(a.amount) FILTER (WHERE p.status = 'POSTED'), 0)::text AS allocated
          FROM deliveries d LEFT JOIN customer_payment_allocations a ON a.delivery_id = d.id LEFT JOIN customer_payments p ON p.id = a.payment_id
          GROUP BY d.id HAVING d.paid_amount <> COALESCE(SUM(a.amount) FILTER (WHERE p.status = 'POSTED'), 0)`,
  },
  {
    id: "R2",
    area: "receivables",
    rule: "An invoice's reduced amount equals the applications of balance reductions still in force (reversed ones excluded)",
    sql: `SELECT d.invoice_number, d.adjusted_amount::text AS adjusted, COALESCE(SUM(x.amount) FILTER (WHERE x.adjustment_id IN (${ACTIVE_REDUCTIONS})), 0)::text AS applied
          FROM deliveries d LEFT JOIN shop_adjustment_allocations x ON x.delivery_id = d.id
          GROUP BY d.id HAVING d.adjusted_amount <> COALESCE(SUM(x.amount) FILTER (WHERE x.adjustment_id IN (${ACTIVE_REDUCTIONS})), 0)`,
  },
  {
    id: "R3",
    area: "receivables",
    rule: "A balance increase's paid and reduced amounts equal its posted payments and the reductions in force applied to it",
    sql: `SELECT i.adjustment_number, i.paid_amount::text AS paid, i.adjusted_amount::text AS adjusted,
                 (SELECT COALESCE(SUM(a.amount), 0) FROM customer_payment_allocations a JOIN customer_payments p ON p.id = a.payment_id WHERE a.balance_adjustment_id = i.id AND p.status = 'POSTED')::text AS allocated,
                 (SELECT COALESCE(SUM(x.amount), 0) FROM shop_adjustment_allocations x WHERE x.item_adjustment_id = i.id AND x.adjustment_id IN (${ACTIVE_REDUCTIONS}))::text AS applied
          FROM shop_balance_adjustments i
          WHERE i.direction = 'INCREASE' AND i.type <> 'REVERSAL'
            AND (i.paid_amount <> (SELECT COALESCE(SUM(a.amount), 0) FROM customer_payment_allocations a JOIN customer_payments p ON p.id = a.payment_id WHERE a.balance_adjustment_id = i.id AND p.status = 'POSTED')
              OR i.adjusted_amount <> (SELECT COALESCE(SUM(x.amount), 0) FROM shop_adjustment_allocations x WHERE x.item_adjustment_id = i.id AND x.adjustment_id IN (${ACTIVE_REDUCTIONS})))`,
  },
  {
    id: "R4",
    area: "receivables",
    rule: "A posted shop payment is fully allocated to invoices or balance increases (no unallocated money)",
    sql: `SELECT p.receipt_number, p.amount::text AS amount, COALESCE(SUM(a.amount), 0)::text AS allocated
          FROM customer_payments p LEFT JOIN customer_payment_allocations a ON a.payment_id = p.id
          WHERE p.status = 'POSTED' GROUP BY p.id HAVING p.amount <> COALESCE(SUM(a.amount), 0)`,
  },
  {
    id: "R5",
    area: "receivables",
    rule: "A reduction in force was applied in full (its applications add up to its amount)",
    sql: `SELECT a.adjustment_number, a.amount::text AS amount, COALESCE(SUM(x.amount), 0)::text AS applied
          FROM shop_balance_adjustments a LEFT JOIN shop_adjustment_allocations x ON x.adjustment_id = a.id
          WHERE a.id IN (${ACTIVE_REDUCTIONS}) GROUP BY a.id HAVING a.amount <> COALESCE(SUM(x.amount), 0)`,
  },
  {
    id: "R6",
    area: "receivables",
    rule: "A shop has at most one opening balance in force (T124: a wrong one is reversed before another is entered)",
    sql: `SELECT s.name AS shop, COUNT(*)::int AS openings
          FROM shop_balance_adjustments a JOIN shops s ON s.id = a.shop_id
          WHERE a.type = 'OPENING_BALANCE' AND NOT EXISTS (SELECT 1 FROM shop_balance_adjustments r WHERE r.reversal_of_id = a.id)
          GROUP BY s.id, s.name HAVING COUNT(*) > 1`,
  },
  // -------------------------------------------------------------- purchases
  {
    id: "P1",
    area: "purchases",
    rule: "A purchase total equals the sum of its lines",
    sql: `SELECT p.purchase_number, p.total_amount::text AS total, COALESCE(SUM(l.line_total), 0)::text AS lines_total
          FROM purchases p LEFT JOIN purchase_lines l ON l.purchase_id = p.id GROUP BY p.id HAVING p.total_amount <> COALESCE(SUM(l.line_total), 0)`,
  },
  {
    id: "P2",
    area: "purchases",
    rule: "A purchase's paid amount equals its posted supplier payment allocations, and its credited amount its posted supplier credits",
    sql: `SELECT p.purchase_number, p.paid_amount::text AS paid, p.adjusted_amount::text AS adjusted,
                 (SELECT COALESCE(SUM(a.amount), 0) FROM supplier_payment_allocations a JOIN supplier_payments s ON s.id = a.supplier_payment_id WHERE a.purchase_id = p.id AND s.status = 'POSTED')::text AS allocated,
                 (SELECT COALESCE(SUM(c.amount), 0) FROM purchase_adjustments c WHERE c.purchase_id = p.id AND c.status = 'POSTED')::text AS credits
          FROM purchases p
          WHERE p.paid_amount <> (SELECT COALESCE(SUM(a.amount), 0) FROM supplier_payment_allocations a JOIN supplier_payments s ON s.id = a.supplier_payment_id WHERE a.purchase_id = p.id AND s.status = 'POSTED')
             OR p.adjusted_amount <> (SELECT COALESCE(SUM(c.amount), 0) FROM purchase_adjustments c WHERE c.purchase_id = p.id AND c.status = 'POSTED')`,
  },
  {
    id: "P3",
    area: "purchases",
    rule: "A posted supplier payment is fully allocated to purchases or opening balances",
    sql: `SELECT s.payment_number, s.amount::text AS amount, COALESCE(SUM(a.amount), 0)::text AS allocated
          FROM supplier_payments s LEFT JOIN supplier_payment_allocations a ON a.supplier_payment_id = s.id
          WHERE s.status = 'POSTED' GROUP BY s.id HAVING s.amount <> COALESCE(SUM(a.amount), 0)`,
  },
  {
    id: "P4",
    area: "purchases",
    rule: "A purchase line's received quantity equals what its confirmed GRN lines delivered",
    sql: `SELECT p.purchase_number, l.line_no, l.received_quantity::text AS received, COALESCE(SUM(gl.quantity_received) FILTER (WHERE g.status = 'CONFIRMED'), 0)::text AS grn_received
          FROM purchase_lines l JOIN purchases p ON p.id = l.purchase_id LEFT JOIN grn_lines gl ON gl.purchase_line_id = l.id LEFT JOIN goods_received_notes g ON g.id = gl.grn_id
          GROUP BY p.purchase_number, l.id HAVING l.received_quantity <> COALESCE(SUM(gl.quantity_received) FILTER (WHERE g.status = 'CONFIRMED'), 0)`,
  },
  {
    id: "P5",
    area: "purchases",
    rule: "A supplier opening balance's paid amount equals its posted supplier payment allocations; a voided one carries none (T124)",
    sql: `SELECT o.balance_number, o.status::text AS status, o.paid_amount::text AS paid,
                 COALESCE(SUM(a.amount) FILTER (WHERE s.status = 'POSTED'), 0)::text AS allocated
          FROM supplier_opening_balances o LEFT JOIN supplier_payment_allocations a ON a.opening_balance_id = o.id
               LEFT JOIN supplier_payments s ON s.id = a.supplier_payment_id
          GROUP BY o.id
          HAVING o.paid_amount <> COALESCE(SUM(a.amount) FILTER (WHERE s.status = 'POSTED'), 0)
              OR (o.status = 'VOIDED' AND COALESCE(SUM(a.amount) FILTER (WHERE s.status = 'POSTED'), 0) <> 0)`,
  },
  {
    id: "P6",
    area: "purchases",
    rule: "A supplier has at most one posted opening balance (T124: a wrong one is voided before another is entered)",
    sql: `SELECT s.name AS supplier, COUNT(*)::int AS openings
          FROM supplier_opening_balances o JOIN suppliers s ON s.id = o.supplier_id
          WHERE o.status = 'POSTED' GROUP BY s.id, s.name HAVING COUNT(*) > 1`,
  },
  // ------------------------------------------------------------------- cash
  {
    id: "C1",
    area: "cash",
    rule: "Every shop payment, supplier payment and expense has exactly one cashbook entry of the same amount; a voided one is reversed exactly once, a posted one never",
    sql: `SELECT * FROM (
            SELECT 'shop payment' AS kind, p.receipt_number AS ref, p.status::text AS status, p.amount, COUNT(e.id) AS entries, COUNT(r.id) AS reversals, MIN(e.amount) AS entry_amount
            FROM customer_payments p LEFT JOIN cashbook_entries e ON e.customer_payment_id = p.id LEFT JOIN cashbook_entries r ON r.reversal_of_id = e.id GROUP BY p.id
            UNION ALL
            SELECT 'supplier payment', s.payment_number, s.status::text, s.amount, COUNT(e.id), COUNT(r.id), MIN(e.amount)
            FROM supplier_payments s LEFT JOIN cashbook_entries e ON e.supplier_payment_id = s.id LEFT JOIN cashbook_entries r ON r.reversal_of_id = e.id GROUP BY s.id
            UNION ALL
            SELECT 'expense', x.expense_number, x.status::text, x.amount, COUNT(e.id), COUNT(r.id), MIN(e.amount)
            FROM expenses x LEFT JOIN cashbook_entries e ON e.expense_id = x.id LEFT JOIN cashbook_entries r ON r.reversal_of_id = e.id GROUP BY x.id) t
          WHERE entries <> 1 OR entry_amount <> amount OR reversals <> (CASE WHEN status = 'VOIDED' THEN 1 ELSE 0 END)`,
  },
  {
    id: "C2",
    area: "cash",
    rule: "A cashbook reversal moves the same amount in the opposite direction",
    sql: `SELECT r.id::text AS reversal, o.direction::text AS original, r.direction::text AS reversed, o.amount::text AS amount, r.amount::text AS reversed_amount
          FROM cashbook_entries r JOIN cashbook_entries o ON o.id = r.reversal_of_id
          WHERE r.entry_type <> 'REVERSAL' OR r.amount <> o.amount OR r.direction = o.direction OR o.entry_type = 'REVERSAL'`,
  },
  {
    id: "R7",
    area: "receivables",
    rule: "A replacement shop receipt (T129) replaces a voided receipt of the same shop and method, for a smaller amount",
    sql: `SELECT n.receipt_number AS replacement, o.receipt_number AS replaces, o.status::text AS replaced_status, n.amount::text AS amount, o.amount::text AS replaced_amount
          FROM customer_payments n JOIN customer_payments o ON o.id = n.replaces_payment_id
          WHERE o.status <> 'VOIDED' OR o.shop_id <> n.shop_id OR o.method <> n.method OR n.amount >= o.amount`,
  },
  // ------------------------------------------------------- business balance
  {
    id: "B1",
    area: "business balance",
    rule: "A business balance reversal reverses an ordinary entry once, with the same source and amount in the opposite direction",
    sql: `SELECT r.entry_number AS reversal, o.entry_number AS original, r.source::text AS source, o.source::text AS original_source, r.amount::text AS amount, o.amount::text AS original_amount
          FROM business_balance_entries r JOIN business_balance_entries o ON o.id = r.reversal_of_id
          WHERE r.source <> o.source OR r.amount <> o.amount OR r.direction = o.direction OR o.reversal_of_id IS NOT NULL`,
  },
  {
    id: "B2",
    area: "business balance",
    rule: "At most one opening business balance is in force (a different one is set only after reversing it)",
    sql: `SELECT COUNT(*)::int AS openings, string_agg(e.entry_number, ', ') AS entries
          FROM business_balance_entries e
          WHERE e.source = 'OPENING' AND e.reversal_of_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM business_balance_entries r WHERE r.reversal_of_id = e.id)
          HAVING COUNT(*) > 1`,
  },
  // ----------------------------------------------------------------- orders
  {
    id: "O1",
    area: "orders",
    rule: "An order waiting for delivery has no money on it: nothing paid or reduced, no payment or reduction applied (it joins the shop's balance when delivered, T134)",
    sql: `SELECT d.order_number, d.paid_amount::text AS paid, d.adjusted_amount::text AS adjusted,
                 (SELECT COUNT(*) FROM customer_payment_allocations a WHERE a.delivery_id = d.id)::int AS payments,
                 (SELECT COUNT(*) FROM shop_adjustment_allocations x WHERE x.delivery_id = d.id)::int AS reductions
          FROM deliveries d
          WHERE d.fulfilment_status = 'PENDING_DELIVERY'
            AND (d.paid_amount <> 0 OR d.adjusted_amount <> 0
                 OR EXISTS (SELECT 1 FROM customer_payment_allocations a WHERE a.delivery_id = d.id)
                 OR EXISTS (SELECT 1 FROM shop_adjustment_allocations x WHERE x.delivery_id = d.id))`,
  },
  {
    id: "O2",
    area: "orders",
    rule: "A delivered order records its delivery once (day on or after the order date, time, who, and the payment summary) and is sold on that day; an order waiting for delivery has none of it",
    sql: `SELECT d.order_number, d.fulfilment_status::text AS fulfilment, d.order_date::text AS ordered, d.delivered_on::text AS delivered
          FROM deliveries d
          WHERE d.order_number IS NOT NULL
            AND ((d.fulfilment_status = 'DELIVERED') IS DISTINCT FROM (d.delivered_on IS NOT NULL AND d.delivered_at IS NOT NULL AND d.delivered_by_id IS NOT NULL
                                                                      AND d.previous_balance IS NOT NULL AND d.received_at_delivery IS NOT NULL)
                 OR d.delivered_on < d.order_date
                 OR (d.fulfilment_status = 'DELIVERED' AND d.revision = 1 AND d.delivery_date <> d.delivered_on))`,
  },
  {
    id: "O3",
    area: "orders",
    rule: "The money received at a delivery (its payment summary) equals the receipt recorded with it (a receipt replaced later still counts as received then)",
    sql: `SELECT d.invoice_number, d.received_at_delivery::text AS received, x.receipts::text AS receipts
          FROM deliveries d
          CROSS JOIN LATERAL (SELECT COALESCE(SUM(p.amount), 0) AS receipts FROM customer_payments p
                              WHERE p.notes = 'Received on delivery ' || d.invoice_number AND p.replaces_payment_id IS NULL) x
          WHERE d.received_at_delivery IS NOT NULL AND d.received_at_delivery <> x.receipts`,
  },
];

export type IntegrityResult = { check: IntegrityCheck; violations: Record<string, unknown>[] };

/** Runs every check with any `query(sql)` function (pg Client or similar). */
export async function runIntegrityChecks(query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>): Promise<IntegrityResult[]> {
  const results: IntegrityResult[] = [];
  for (const check of INTEGRITY_CHECKS) results.push({ check, violations: (await query(check.sql)).rows });
  return results;
}
