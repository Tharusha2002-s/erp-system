# Implementation Plan

Stage-by-stage plan for the Retail Distribution & Inventory Management System (SRS v5.3). Status per stage is tracked in [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md); the reasoning behind technical choices is in [TECHNICAL-DECISIONS.md](TECHNICAL-DECISIONS.md).

| Stage | Scope | SRS | Status |
|---|---|---|---|
| 1 | Prisma + Neon, full database schema | 3, 6 | Done |
| 2 | Owner authentication, sessions, app shell | 4.1 | Done |
| 3 | Dashboard from live data | 8.1 | Done |
| 4 | Products (Cloudinary images), categories, suppliers, shops | 4.2–4.4 | Done |
| 5 | **Purchases** | 4.5, 7.2 | **Done** |
| 6 | GRN: receive goods into batches, discrepancies, print/PDF | 4.5 (GRN), 7.3, App. B | Next |
| 7 | Inventory: batch list, stock movements, adjustments, valuation | 4.6 | Planned |
| 8 | Deliveries and shop invoices (manual batch selection, Sinhala PDF) | 4.7, 4.9, 7.4–7.5, App. D | Planned |
| 9 | Payments: shop collections, supplier settlements, allocations, adjustments | 4.8, 4.10, 7.6–7.7 | Planned |
| 10 | Expenses and cashbook | 4.11, 7.8 | Planned |
| 11 | Reports (PDF/Excel) and audit views | 4.12, 8.2 | Planned |
| 12 | Settings (business profile, numbering, units), Android APK (Capacitor) | 4.1, 2.3 | Planned |

---

## Stage 5: Purchases (implemented)

### Workflow

```
            place order (+ optional "paid now")              GRN (Stage 6)              GRN
  DRAFT ─────────────────────────────────────► ORDERED ─────────────► PARTIALLY_RECEIVED ─────► RECEIVED
    │                                             │
    └──────── cancel (reason) ──────► CANCELLED ◄─┘  (only while nothing is received)
```

| Step | Effect in the database |
|---|---|
| Save draft | `purchases` (DRAFT, reference assigned) + `purchase_lines` with name/code/unit snapshots. No batches, no money, no stock. |
| Place order | One `stock_batches` row per line: **quantity 0**, `PENDING_RECEIPT`. Optional payment: `supplier_payments` + `supplier_payment_allocations` + one `cashbook_entries` OUT. `paid_amount` / `payment_status` updated. All in one transaction. |
| Edit an order | Allowed only before any receipt; lines and their empty batches are replaced; the total must stay ≥ paid. |
| Cancel | DRAFT → CANCELLED. ORDERED → CANCELLED: batches VOIDED, the payment made when ordering VOIDED with a cashbook REVERSAL. Refused after any receipt. |
| Receive (Stage 6) | GRN confirmation will add accepted quantity to the batch, increase `purchase_lines.received_quantity` (CHECK ≤ ordered) and call `refreshReceiptStatus()`. |

### Hand-off to Stage 6 (GRN)

- **Choosing a purchase:** GRNs are created for ORDERED or PARTIALLY_RECEIVED purchases. Outstanding per line = `quantity − received_quantity`.
- **Each line already has its batch** (`stock_batches.purchase_line_id`), so accepted quantity goes to `initial_quantity` / `remaining_quantity` with a GRN_RECEIPT stock movement.
- **Keeping status in sync:** call `refreshReceiptStatus(tx, purchaseId)` (in `lib/purchases/posting.ts`) after confirming or voiding a GRN.
- **Locking:** `canEditLines` / `canCancel` already block edits and cancellation once a GRN exists.
- **Open question for Stage 6:** how to close a line whose remaining quantity will never arrive (short supply). Proposed: a "close short" GRN option that records the shortage and a purchase adjustment for its value.
