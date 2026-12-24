# Implementation Plan

Stage-by-stage plan for the Retail Distribution & Inventory Management System (SRS v5.3). Status per stage is tracked in [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md); the reasoning behind technical choices is in [TECHNICAL-DECISIONS.md](TECHNICAL-DECISIONS.md).

| Stage | Scope | SRS | Status |
|---|---|---|---|
| 1 | Prisma + Neon, full database schema | 3, 6 | Done |
| 2 | Owner authentication, sessions, app shell | 4.1 | Done |
| 3 | Dashboard from live data | 8.1 | Done |
| 4 | Products (Cloudinary images), categories, suppliers, shops | 4.2–4.4 | Done |
| 5 | Purchases | 4.5, 7.2 | Done |
| 6 | GRN: receive goods into batches, discrepancies, print/PDF | 4.5 (GRN), 7.3, App. B | Done |
| 7 | Inventory: batches, stock movements, adjustments, low stock, valuation and reports | 4.6, 8.1–8.2 (stock) | Done |
| 8 | Deliveries and shop invoices (manual batch selection, batch-level cost and profit, Sinhala invoice, void) | 4.7, 4.9, 7.4–7.5, App. D | Done |
| 9 | Payments and finance: shop collections and balance adjustments, supplier payments, expenses, cashbook, financial overview and reports | 4.8, 4.10, 4.11, 7.6–7.8, 8.1–8.2 (finance) | Done |
| 9+ | Shop receipt for 58/80 mm thermal printers (print, Bluetooth, image), business profile settings, Excel export | 4.9, 4.12, 6, App. D | Done (requested after Stage 9) |
| 10 | **Reports & analytics: dashboard (KPIs, 9 charts), 14 report categories / 43 reports, period presets, per-report filters, CSV / Excel / print-PDF** | 4.13, 8.1–8.2 | **Done** |
| 11 | **Testing, security audit and performance: full audit, fixes, integrity checks, phone and Sinhala PDF sweeps ([report](STAGE-11-AUDIT-REPORT.md))** | 5, 6 | **Done** |
| 12 | **Android app: Capacitor shell for the hosted site; native print, Bluetooth, share, downloads, camera, back button; signed release pipeline ([report](STAGE-12-ANDROID-REPORT.md))** | 2.3, App. C | **Done** |
| 13A | **Deployment readiness: Vercel / Neon / Cloudinary audit, serverless database pool, upload limit, region, CI, environment docs ([report](STAGE-13A-DEPLOYMENT-READINESS-REPORT.md))** | 2.3 | **Done** |
| 13B | Deployment (Neon branches, Vercel project, first deploy, production release APK) | 2.3 | Next (needs the owner's approval and account connections) |
| later | Audit log views, remaining settings (numbering, units) | 4.1, 4.12 | Planned |
---

## Stage 13A: Deployment readiness (implemented)

No deployment. Findings, fixes and the manual steps: [STAGE-13A-DEPLOYMENT-READINESS-REPORT.md](STAGE-13A-DEPLOYMENT-READINESS-REPORT.md); variables: [DEPLOYMENT-ENVIRONMENT-VARIABLES.md](DEPLOYMENT-ENVIRONMENT-VARIABLES.md).

| Added / changed | Purpose |
|---|---|
| `.github/workflows/ci.yml` | Lint, types, unit tests, build on PRs and pushes to `master` |
| `vercel.json` | Function region `sin1` (next to Neon) |
| `lib/db/create-client.ts` | Serverless-safe pool (Vercel idle-connection cleanup) |
| `lib/cloudinary.ts`, `components/products/image-field.tsx`, `next.config.ts` | 4 MB upload / 4.5 MB body (Vercel limit) |
| `package.json` | `engines` 24.x, `typecheck` runs `next typegen` first |
| `.env.example`, `CLAUDE.md` | All variables (placeholders); project rules and commands |

## Stage 12: Android app (implemented)

Remote-hosted Capacitor wrapper: the APK loads the hosted HTTPS site; no database, server code or secrets in the APK. Details, commands and results: [STAGE-12-ANDROID-REPORT.md](STAGE-12-ANDROID-REPORT.md).

| Added | Purpose |
|---|---|
| `capacitor.config.ts`, `android/`, `mobile/src`, `mobile/assets` | App configuration, Android project, local error page, icon sources |
| `scripts/android.ts` (`npm run android:debug / android:release / android:keystore / android:open`) | Validated builds, release signing from a key outside the repo |
| `lib/native/*`, `components/native/native-app.tsx`, `components/list/download-link.tsx` | Print, files / share, back button, splash; no-ops in a browser |
| `NativePrintPlugin.java`, `MainActivity.java` | Android print framework; cookie flush on pause |
| `tests/android`, `playwright.android.config.ts`, `tests/unit/android.test.ts` | Device test of the real APK; unit tests |

### Hand-off to Stage 13 (deployment)

- Deploy the site on HTTPS, then `CAP_SERVER_URL=https://<address> npm run android:release` for the production APK.
- Set the database pool for the chosen host (see the report's remaining issues).

## Stage 11: Audit (implemented)

Full audit of Stages 1–10 against code, database and tests; findings, fixes and remaining items are in [STAGE-11-AUDIT-REPORT.md](STAGE-11-AUDIT-REPORT.md).

| Added | Purpose |
|---|---|
| `lib/integrity/checks.ts`, `scripts/integrity.ts` (`npm run db:integrity`) | 19 read-only reconciliation rules (stock, sales, receivables, purchases, cash) |
| `tests/e2e/zz-integrity.spec.ts` | Runs last: owner's two-batch example, integrity over all suite data, reports vs SQL, every route on a phone, Sinhala PDFs, headers, open redirect |
| `tests/unit/audit.test.ts` | Redirect sanitizer, calendar days, integrity-check safety |

### Hand-off to Stage 12 (Android)

See section 14 of the audit report: Capacitor shell loading the HTTPS site; native print, BLE printing (reuse `lib/printing/escpos.ts`), share and file downloads; larger touch targets; back-button handling.

## Stage 10: Reports & analytics (implemented)

```
  /reports        period chips (Today … This year, Custom) ─► KPIs + charts + report library
  /reports/view   grouped menu ─► report ─► filters it declares ─► table (50 rows/page, totals over all rows)
                                                                 ├► CSV (UTF-8 BOM) / Excel  (/api/export/report?scope=reports)
                                                                 └► Print / Save as PDF (A4 landscape, app chrome hidden)
  Every figure recomputed from records with the module rules (valid invoices, accepted GRN qty,
  batch costs never averaged, outstanding from shopBalances / supplierBalances, cashbook active totals)
```

| Module | Purpose |
|---|---|
| `lib/reports/catalog.ts` | 14 categories, 43 reports and the filters each one uses |
| `lib/reports/period.ts`, `filters.ts`, `filter-fields.ts`, `links.ts` | Period presets and buckets; validated filter parsing; filter labels and descriptions; links and Stage 9 redirects (pure, unit-tested) |
| `lib/reports/build-trade.ts`, `build-accounts.ts`, `build-profit.ts`, `run.ts` | Report builders (server-side SQL aggregation) and the dispatcher |
| `lib/reports/analytics.ts` | Dashboard KPIs, trends and rankings |
| `lib/export/csv.ts`, `report-export.ts` | CSV writer; report export (CSV / Excel) with heading, period and filters |
| `components/reports/*` | Column chart (1–2 series, tooltip, table view), bar list, stock status bar, period picker, filter bar, report select |

### Hand-off to Stage 11

- Report kinds are added in `catalog.ts` + a builder + one `case` in `run.ts`; the menu, filters and exports follow automatically.
- Audit entries are not written for report views or exports (read-only); Stage 11 can add export auditing if wanted.

## Stage 9: Payments and finance (implemented)

```
  Shop receivable items: POSTED invoices + balance INCREASES      (outstanding = amount − paid − adjusted)
        ▲ payments (RCPT): parts per chosen item ── one money-in cashbook entry
        ▲ REDUCTIONS (SBA: discount, write-off, correction): applied oldest first ── no cash
  Shop outstanding = Σ items = invoices − payments + increases − reductions     (computed, never stored)
  Supplier payable = ordered/received purchases − payments (SP) − GRN credits   ── one money-out entry per payment
  Expenses (EXP) ── one money-out entry each              Manual cash: opening balance, owner in / out
  Every void or reversal = a new linked record (payment VOIDED + cashbook reversal, REVERSAL adjustment)
  Locks: shop row (or supplier row) first, then invoices, then batches
  Profit: gross = sales − batch COGS; net = gross − discounts − bad debts − expenses (corrections excluded)
```

| Page | Purpose |
|---|---|
| `/payments` | Financial overview for a period: receivables, payables, profit, cash flow, expenses by category |
| `/payments/receivables`, `/payments/shops/[id]`, `/statement` | Shop balances; shop account (open items, payments, adjustments, invoices); printable statement |
| `/payments/collect`, `/payments/received`, `/[id]`, `/receipt` | Record a shop payment over chosen invoices; payment history; detail with void; printable receipt |
| `/payments/adjustments`, `/new`, `/[id]`, `/note` | Balance adjustments (increase / reduce, reason, confirmation); detail with reversal; printable note |
| `/payments/payables`, `/payments/suppliers/[id]`, `/pay-supplier`, `/supplier-payments`, `/[id]`, `/voucher` | Supplier balances and accounts; pay over chosen purchases; history; void; printable voucher |
| `/payments/cashbook`, `/new` | Ledger with running balance and filters; manual opening balance / owner entries (reversible) |
| `/expenses`, `/new`, `/[id]`, `/categories` | Expenses with filters and category totals; void; category management |
| `/reports` | Profit and loss, gross profit, sales and collections, shop outstanding, statement, payments, adjustments, supplier outstanding and payments, purchases and payments, expenses, cashbook (printable) |

### Hand-off to Stage 10

- Balances: `shopBalances()` / `supplierBalances()` in `lib/finance/queries.ts`; profit and cash: `getFinanceOverview()` and `getFinanceReport()` in `lib/finance/reports.ts` (all from records).
- Excel export can reuse the `ReportTable` shape (columns, rows with typed cells, totals).
- Audit entries written so far: `payment.shop.*`, `payment.supplier.*`, `shop.balance.*`, `expense.*`, `cashbook.*` (plus earlier stages).

## Stage 8: Deliveries and shop invoices (implemented)

```
  New delivery: shop ─► product (English/Sinhala search, only with stock) ─► tick batch(es) ─► qty + selling + retail price per batch
        │  live figures per allocation: total, cost (that batch's price), profit, shop margin; warnings, never blocks
        ▼  Review ─► Confirm (one transaction, chosen batches locked FOR UPDATE, one-time request id)
  deliveries (INV-YYYY-NNNNNN, shop snapshot, totals, COGS)
     └─ delivery_lines = one per BATCH ALLOCATION (product/name/price/cost snapshots)
           └─ moveStock(DELIVERY_OUT) on exactly that batch  (refuses to go below zero)
     └─ optional payment received now ─► customer_payments (RCPT) + allocation + cashbook IN
  Void (reason) ─► DELIVERY_REVERSAL to the SAME batches, payment voided + cashbook reversal, invoice kept as VOID
  Correction   ─► "Copy to new delivery" from the voided invoice
```

| Page | Purpose |
|---|---|
| `/deliveries` | Monthly sales, gross profit (owner), outstanding, voided; delivery list (search, shop, status, payment, dates, pages; print and open) |
| `/deliveries/new` | Delivery form: shop search (+ new shop), product search, batch allocation, prices, live totals, payment now, review dialog |
| `/deliveries/[id]` | Owner view: every batch allocation with cost and profit, totals, payments, stock movements, void / copy |
| `/deliveries/[id]/invoice` | Shop invoice / receipt: Sinhala names, selling and retail prices, estimated shop margin, paid and outstanding; print / PDF; no costs |
| `/invoices` | Invoice register: total, paid, outstanding; filters incl. product (history by product) |
| `/shops/[id]` | Delivery history (products, quantities, total, payment) and outstanding balance; "New delivery" |

### Hand-off to Stage 9 (Payments)

- **Outstanding** per invoice = `total_amount − paid_amount − adjusted_amount` (posted invoices); `payment_status` is derived from it (DB CHECK). Shops' balances already read these columns.
- **Later collections:** create `customer_payments` (RCPT) + `customer_payment_allocations` (one per invoice, never more than outstanding) + one `cashbook_entries` CUSTOMER_PAYMENT row, and update each invoice's `paid_amount` / `payment_status` in the same transaction. `lib/deliveries/posting.ts` `recordPaymentAtDelivery()` is the single-invoice version.
- **Invoice adjustments** (discount, write-off, return credit) go to `invoice_adjustments` and `adjusted_amount`.
- **Voiding a delivery** refuses payments shared with other invoices and posted adjustments (`deliveryVoidBlock`); Payments must offer their own reversal.
- **Profit reports:** company COGS = Σ `line_cost` (or `deliveries.cogs_amount`), gross profit = Σ (`line_total` − `line_cost`) over POSTED deliveries; shop potential profit = Σ `shop_potential_profit`.

## Stage 7: Inventory and batches (implemented)

```
  GRN (Stage 6) ──GRN_RECEIPT──►  stock_batches.remaining_quantity  ◄── single source of truth
                                       ▲        │
  Adjustment (one chosen batch) ───────┤        ├─► product stock = Σ remaining (ACTIVE batches)
    + reason, date, explanation        │        ├─► stock value   = Σ round(remaining × batch cost, 2)
    + ADJ number, request id, audit    │        └─► status: out (0) / low (≤ reorder level) / in
  Reversal = new linked adjustment ────┘
                every change ──► stock_movements (append-only, before → change → after)
```

| Page | Purpose |
|---|---|
| `/inventory` | Overview: KPI tiles, ledger check, stock alerts, recent movements, product stock list (search, category, stock status, product status, sort, pages) |
| `/inventory/products/[id]` | One product: available, value, reorder level (editable), every batch, recent movements |
| `/inventory/batches`, `/inventory/batches/[id]` | Batch list (search, supplier, status, received date, sort) and batch detail (receipts, quantities, prices, ledger) |
| `/inventory/movements` | Stock ledger with type, product, batch and date filters |
| `/inventory/adjustments`, `/new`, `/[id]` | Adjustment list, form (manual batch selection, review dialog), detail with reversal |
| `/inventory/low-stock` | Low and out-of-stock active products, with inline reorder levels |
| `/inventory/reports` | Current stock, batch-wise, movements, low, out of stock, valuation (printable) |

### Hand-off to Stage 8 (Deliveries)

- **Choosing a batch:** call `listSelectableBatches(productId, "available")` (server) or the `fetchSelectableBatches` Server Action (client). Render with `<BatchSelector>`; it never pre-selects (FR-STK-03).
- **Taking stock:** inside the delivery transaction, call `moveStock(tx, { batchId, change: −quantity, type: "DELIVERY_OUT", source: { deliveryLineId }, … })`. It refuses more than the batch holds (conditional UPDATE + row lock) by throwing `InsufficientStockError`; map that to a field error on the line.
- **Voiding a delivery:** `moveStock(… DELIVERY_REVERSAL, +quantity)` back to the **same** batch (SRS 5.5).
- **Snapshots:** copy `stock_batches.unit_cost` / `recommended_unit_price` into the delivery line (owner-only fields) at the moment of delivery.
- **Movement references** already link `DELIVERY_*` movements to `/deliveries/[id]`.

## Stage 6: GRN (implemented)

```
  ORDERED / PARTIALLY_RECEIVED purchase
        │  Receive goods → enter received / damaged / rejected per line (+ close short)
        ▼  Confirm (one transaction, purchase + lines locked, one-time request id)
  GRN (CONFIRMED) ──► accepted qty into each line's batch  (+ GRN_RECEIPT movement)
        │           ──► purchase_lines.received (+closed) ──► purchase status recomputed
        │           ──► GRN_REJECTION / GRN_SHORTAGE adjustments ──► supplier payable reduced (capped)
        └─ Void (reason) ──► GRN_REVERSAL movements, quantities and adjustments reversed (only if stock unused)
```

### Hand-off to Stage 7 (Inventory)

- **Batches:** `stock_batches` (one per purchase line) hold `initial_quantity` (total accepted) and `remaining_quantity`; available stock = Σ remaining of ACTIVE batches.
- **Receipts:** each is a `GRN_RECEIPT` movement linked to its `grn_lines` row (GRN, purchase line, unit cost, received date). List these per batch instead of creating another receipt table.
- **Ledger:** every stock change must be a `stock_movements` row with `balance_after`; Σ movements per batch = remaining (already true for GRN receipts and reversals).
- **Adjustments:** use `stock_adjustments` with the ADJUSTMENT movement type. Reducing a batch below what a GRN accepted makes that GRN non-voidable (already enforced).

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
