# Implementation Status

**Last updated:** 2026-12-24 (branding and A4 documents)
**Current stage:** Stage 13A (deployment readiness): **complete** ([readiness report](STAGE-13A-DEPLOYMENT-READINESS-REPORT.md)). Nothing deployed; no database changes. The deployment itself (13B) waits for the owner's approval.

| Stage | Scope | Status |
|---|---|---|
| 1 | Prisma + Neon setup, database schema design ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)) | Done |
| 2 | Database implementation, owner authentication, app shell UI | Done |
| 3 | Owner dashboard: KPIs, charts, overview and recent activity from live data | Done |
| 4 | Master data: products (with Cloudinary images), categories, suppliers, shops | Done |
| 5 | Purchases: drafts, orders, payment at purchase, cancellation, receipt status rules | Done |
| 6 | GRN: receiving goods into batches, discrepancies, purchase status, void, printable document | Done |
| 7 | Inventory: overview, product stock, batches, movement ledger, adjustments, low stock, reports | Done |
| 8 | Deliveries and shop invoices: manual multi-batch selection, batch-level cost and profit, Sinhala invoice, void and correction | Done |
| 9 | Payments and finance: shop payments and balance adjustments, supplier payments, expenses, cashbook, financial overview and reports | Done |
| 9+ | Shop receipt for 58/80 mm thermal printers (print, Bluetooth, image), business profile, Excel export of all reports | Done |
| 10 | Reports & analytics: dashboard with KPIs and charts, 14 report categories (43 reports), period presets and filters, CSV / Excel / print-PDF | **Done** |
| 11 | Complete testing, security audit and performance review; fixes; integrity checks | **Done** |
| 12 | Android app (Capacitor wrapper of the hosted site): debug APK tested on an emulator, signed release pipeline | **Done** |
| 13A | Deployment readiness (Vercel / Neon / Cloudinary audit and fixes, CI, environment docs) | **Done** |
| 13A+ | Branding: business logo upload, A4 report / invoice / GRN layout from the owner's template, favicon and app icons | **Done** |
| 13A+ | Login page redesign: split screen with an interactive, code-generated distribution-network artwork (`components/auth/network-canvas.tsx`: pointer reacts, tap sends deliveries, "Generate" draws a new network, still frame with reduced motion); banner layout on phones and in the Android app | **Done** |
| 13A+ | Bluetooth printing fix for the owner's HPRT HM-A200U (58 mm, ESC/POS, Bluetooth 4.0 LE): sends to the real print characteristic (known print UUIDs first, never notify / settings channels), 20-byte writes in the Android browser and automatic fallback to 20 bytes when a printer refuses larger writes, paced at 8 KB/s, 64-row raster bands, receipt switches to 58 / 80 mm from the printer's Bluetooth name, plain-language errors | **Done** |
| 13A+ | Thermal receipt printing through **RawBT** on Android (HPRT HM-A200U, 58 mm): "Print with RawBT" hands RawBT the receipt as an ESC/POS raster image (Sinhala exact), RawBT-not-installed / did-not-open messages, confirmation before a second copy, never reports "printed"; receipt page prints on receipt-sized paper (never A4), 48 mm content width, date and time, business contact, payment status, the shop's estimated margin (Settings switch); 58 / 80 mm receipt PDF; links between the A4 invoice and the receipt; setup and troubleshooting help on the page and in `docs/RAWBT-PRINTING.md` | **Done** (physical printer test pending) |
| 13A+ | Recommended selling price removed everywhere (purchase form and pages, GRN, batch, product page, stock report, export, delivery warning); deliveries take our selling price from the product's last delivery; no migration | **Done** |
| 13A+ | Security / performance review: audit report; safe error and not-found pages; tighter Permissions-Policy; dependency audit in CI + Dependabot; layout-shift / LCP regression test; Vercel Speed Insights | **Done** (Speed Insights: owner enables it in Vercel) |
| 13A+ | **Shop retail price from purchasing to deliveries**: retail price on the purchase line, kept per batch (migration, nullable), shown on the GRN and batch page; deliveries fill in selling and retail price automatically (fallback: last delivery), editable, "use for future deliveries" and batch "Edit selling prices" (audited); issued invoices keep their prices | **Done** (production migration pending) |
| 13A+ | RawBT printing reliability: no false "RawBT didn't open"; print-job state machine (fresh job per attempt, double-tap guard, Retry, Print another copy with a second tap, never blocked); long receipts handed to RawBT as a picture (Intent size limit); 6-line feed; Browser print fallback; tests for 1/20/30-item invoices and complete ESC/POS images | **Done** (physical printer test pending) |
| 13A+ | **Dark mode**: account menu → Appearance (Light / Dark / System), remembered per device, applied before the page paints, follows the device in System mode, Android status bar matches; printouts and paper documents always stay black on white | **Done** |
| 13A+ | Receipt page trimmed to **Print with RawBT** and **Download receipt** (PDF); fixed "A network error occurred." on Android phones (font loading asked for local-Arial fallback faces Android doesn't have, so the receipt image was never made); fonts can no longer block printing | **Done** (physical printer test pending) |
| 13B+ | Deployment and production release APK, audit views, remaining settings | Not started ([plan](IMPLEMENTATION-PLAN.md)) |

Reasoning behind technical choices: [TECHNICAL-DECISIONS.md](TECHNICAL-DECISIONS.md).

---

## Branding and A4 documents (after Stage 13A)

Built from the owner's template (`ERP_A4_Report_Templates.pdf`, 11 A4 pages).

| Area | What changed |
|---|---|
| Business profile | Settings → **Logo**: upload / replace / remove (JPEG, PNG or WebP, max 4 MB, checked on the server by content). Stored in Cloudinary folder `retail-distribution/branding` (a sibling of the product folder, so preview and test runs use their own folder); the database keeps only the URL and public ID (`business_settings.logo_url` / `logo_public_id`, existing columns, **no migration**). The replaced logo is deleted from Cloudinary only after the database no longer points at it. |
| Business data | Row `business_settings` id 1 created on the owner's request (phone and signatory name for the shop receipt), with an audit-log entry. Personal details live only in the database, not in the code. |
| A4 reports (`/reports/view`, all 43 reports) | Letterhead (business name, "Retail Distribution & Inventory Management", address, telephone, email, registration number, logo box; app mark when no logo), centred navy title and description, info box (report period, generated, prepared by = signed-in user, amounts, filters), **Report summary** cards (up to 4, taken only from the report's own totals / summary lines, never recalculated), **Detailed records** table with navy header and zebra rows, **Additional summary / notes**, Prepared / Checked / Authorized by signature block, footer "Confidential business report \| Generated by ERP System" with "Page N of M" on every printed page. Portrait A4; tables with more than 7 columns print landscape. Internal reports carry an "Internal report: shows costs and profit" badge. |
| A4 invoice | Same letterhead and logo, "SALES INVOICE" title, info box (number, date, payment, total), navy line table. Still built only from the shop-facing `CustomerInvoice` (no cost, batch, COGS or profit fields); the e2e test checks the HTML for internal figures. |
| GRN document | Same letterhead and logo, "GOODS RECEIVED NOTE (GRN)" title, navy line table and totals row. |
| Icons | `npm run brand:icons` builds the favicon (`app/favicon.ico` 16/32/48 px), `app/icon.png`, `app/apple-icon.png`, the Android source images (`mobile/assets`) and every Android launcher / adaptive / splash size from one source: the app mark (white boxes on navy `#1f3864`), or the business logo with `npm run brand:icons -- --logo path/to/logo.png`. The sidebar, login and offline-page logo tiles use the same navy. Replaces `scripts/android-assets.ts`. |

Tests: unit `tests/unit/report-document.test.ts` (summary cards, orientation); e2e `receipts.spec.ts` "the logo is uploaded from Settings and printed on the A4 invoice and reports" (Cloudinary upload to the e2e folder, letterhead on invoice and report, no internal figures on the invoice, logo removal). `E2E_SCREENSHOTS=<folder>` also saves `invoice-a4.pdf`, `report-a4.pdf` and `report-a4.png` for visual review.

---

## Stage 12 summary: Android app

Full details: [STAGE-12-ANDROID-REPORT.md](STAGE-12-ANDROID-REPORT.md).

| | |
|---|---|
| Architecture | Capacitor 9.1.1 shell loading the hosted HTTPS site (`lk.retaildistribution.inventory`, v1.0.0, Android 8.0+, target API 37); no database, server code or secrets in the APK |
| Native features | Android print screen (printers / Save as PDF), share sheet for CSV / Excel / receipt images, native Bluetooth LE receipt printing, camera for product photos (no permission), Android back button, splash, edge-to-edge safe areas, "can't connect" screen with retry |
| Security | HTTPS only in release, cleartext only to localhost in debug builds, backups off, release not debuggable, minimal permissions, release key outside the repo |
| Tests | Unit 128/128; web e2e 153/154 (1 transient database disconnect, passes on rerun); device test of the real APK on an Android 17 emulator: full workflow passed; debug and release builds succeed |
| Remaining | Production address (deployment), physical phone and printer test, business logo, database pool for the chosen host |

---

## Stage 11 summary: Testing, security audit and performance

Full details: [STAGE-11-AUDIT-REPORT.md](STAGE-11-AUDIT-REPORT.md).

| | |
|---|---|
| Findings | 14: 0 critical, 1 high, 4 medium, 9 low / informational |
| Fixed | 10: open redirect after login (high); impossible dates accepted in 8 modules; missing CSP / HSTS; no ledger reconciliation (added 19 integrity checks); malformed "balance seen" value; Stage 10 date parser; then, in the follow-up: Prisma CLI advisories (npm overrides, audit 0); client IP for the login limit; 44 px touch targets; audit log entry for every report export |
| Decided, no change | Search index (measured 96 ms at 200,000 invoices: revisit at ~200,000); strict script CSP (would make every page dynamic); direct-SQL e2e fixtures (test shortcuts) |
| Database changes | None |
| Secrets | None exposed (working tree and all 37 commits scanned) |
| Tests | `tsc` and ESLint clean; unit **124/124**; e2e **154/154**; production build passes; `npm audit` 0; `db:check` and `db:integrity` (19/19) on the live database |
| Integrity | Over all e2e data, 0 application-created rows break any rule; reports equal SQL totals |
| Android readiness | All 66 routes fit a touch phone with 44 px controls; Stage 12 needs native print, Bluetooth, share and download handling (report section 14) |

### Code changed

`lib/auth/constants.ts` (redirect), `lib/time.ts` + 9 query / validation files (calendar days), `next.config.ts` (headers), `lib/finance/shop-actions.ts` (balance-seen check), `lib/integrity/checks.ts`, `scripts/integrity.ts`, `package.json` (`db:integrity`, overrides), `tests/unit/audit.test.ts`, `tests/e2e/zz-integrity.spec.ts`; follow-up: `lib/auth/client-ip.ts`, `lib/auth/request-meta.ts`, `app/api/export/report/route.ts`, `app/globals.css`.

---

## Stage 10 summary: Reports & analytics

### Completed functionality

| Feature | What works |
|---|---|
| **Analytics dashboard** (`/reports`) | Period chips (Today, Yesterday, This week, This month, Last month, This year) and a custom from / to, resolved in the business time zone. KPIs: invoiced sales (valid invoices, average invoice), collections, gross profit and margin, net profit / loss, expenses, purchases, paid to suppliers, shops owe now, owed to suppliers now, stock value now; each links to its report. Charts: sales vs collections, gross profit, purchases (per day / week / month), expenses by category, top products, top shops, shop outstanding, supplier outstanding, stock status. Report library of all 14 categories. |
| **Report viewer** (`/reports/view?report=…`) | Grouped menu (sidebar on large screens, select on phones); period picker and only the filters that report uses (shop, supplier, product, category, invoice / payment / purchase / GRN / record status, movement type, method, adjustment type, direction, reversal state, grouping); heading with business name, period, active filters, generated time; 50 rows per page with totals over all rows; "show all rows" for printing; needs-a-shop / needs-a-supplier prompt for statements; "internal report" label on cost and profit reports. |
| **Reports (43)** | **Sales**: trend, invoice lines, by shop, by product, by category, invoice history, voided invoices. **Purchases**: trend, lines, by supplier, by product, by status, outstanding. **GRN**: history, by supplier, by product, partial deliveries, discrepancies, damaged and rejected. **Inventory**: current, low, out of stock, valuation. **Batches**: batch-wise stock and value. **Stock movements**. **Shops**: performance, account statement. **Suppliers**: performance, account statement. **Payments**: shop, supplier. **Outstanding**: shops, suppliers. **Balance adjustments**. **Expenses**: history, trend, by category. **Cashbook**. **Profit**: profit and loss, trend, by product, by shop, by batch. |
| **Exports** | **CSV** (UTF-8 with BOM for Sinhala, formula-injection guard) and **Excel** for every report, with the same filters and a heading (business, title, period, filters, generated time, currency, internal note); **Print / Save as PDF** on an A4-landscape print view. Owner login required. |
| **Old links** | Stage 9 `/reports?report=…` links redirect to the same report in the viewer. |

### Formulas (all recomputed from records; nothing stored or edited)

| Figure | Formula |
|---|---|
| Sales | Σ `total_amount` of POSTED invoices dated in the period (voided invoices listed separately, never summed); line reports use `line_total` |
| Collections | Σ POSTED shop payments in the period (not sales) |
| Purchases | Σ total of ORDERED / PARTIALLY_RECEIVED / RECEIVED purchases dated in the period (not payments) |
| GRN stock | Accepted quantity only; damaged / rejected valued at the line's buying price; short = expected − delivered |
| Stock value | Σ remaining × that batch's buying price, per batch (never averaged, batches never merged) |
| COGS / gross profit | Σ `line_cost` (each line's batch cost snapshot); gross = sales − COGS |
| Net profit | gross − discounts − bad debts written off − expenses (corrections excluded, T65) |
| Shop outstanding | invoices − payments + increases − reductions (`shopBalances()`); statement closing = outstanding |
| Supplier outstanding | purchases − payments − supplier credits (`supplierBalances()`) |
| Cashbook active totals | Σ IN / OUT excluding reversed entries and REVERSAL rows (both still listed) |

### Database changes

None. No migration; existing indexes on the date and status columns are used. No records are written by reports.

### Code

| Module | Purpose |
|---|---|
| `lib/reports/catalog.ts`, `period.ts`, `filters.ts`, `filter-fields.ts`, `links.ts`, `cells.ts` | Catalogue, periods, validated filters, filter descriptions, links, exact decimal sums (pure) |
| `lib/reports/build-trade.ts`, `build-accounts.ts`, `build-profit.ts`, `run.ts`, `analytics.ts`, `options.ts` | Report builders, dispatcher, dashboard data, filter options (owner session checked) |
| `lib/inventory/queries.ts` | + `listMovementsForReport` (capped movement list) |
| `lib/export/csv.ts`, `report-export.ts`, `/api/export/report` | CSV writer; `scope=reports&format=csv|xlsx` |
| `components/reports/*` | Column chart, bar list, stock status bar, period picker, filter bar, report select |
| `app/(app)/reports/page.tsx`, `reports/view/page.tsx` | Dashboard and viewer |
| `app/globals.css` | Second chart series colour (light / dark) |

### Tests

| Check | Result |
|---|---|
| `npx tsc --noEmit`, `npx eslint .` | Clean |
| `npm run test:unit` | **Pass: 116/116** (13 new: period presets incl. year end and leap year, Monday weeks, zero-filled buckets, automatic grouping, catalogue integrity, filter parsing ignores undeclared and invalid values, filter descriptions, Stage 9 link mapping, exact decimal sums, CSV quoting / BOM / formula guard / file names) |
| `npm run test:e2e` | **Pass: 144/144** in a full run (9 new in `tests/e2e/reports.spec.ts`; 2 existing specs updated for the new viewer) |
| Production build | Pass (part of the e2e run) |

The 9 new tests use a self-contained fixture (own supplier, product, category, shops, dated six weeks back) and compare with hand-computed values or SQL: dashboard KPIs equal SQL for the period, charts show the fixture's products and shops, tooltip and table view work, presets change the period; sales count valid invoices only (voided listed, not summed); filter bar changes the URL and rows, undeclared filters are hidden, bad values ignored; GRN reports count only accepted quantity, damaged and rejected values, batch-wise stock keeps two batches separate and valuation = Σ remaining × batch price; profit by batch uses each batch's own price (4,000 + 900), P&L gross and expenses; shop and supplier statements reconcile with outstanding, cashbook active totals equal SQL without reversed entries; CSV has BOM, heading, filters, Sinhala and totals, Excel has the same totals, statement export without a shop is refused; old links redirect, print view hides the menu and filters; exports and pages need login; no horizontal overflow at phone width.

#### Problem found and fixed during Stage 10

- An impossible date such as `2026-02-30` passed the date check (JavaScript rolls it into March) and would have reached PostgreSQL; the period parser now round-trips the date. Found by the new unit test.

### Remaining work and known limitations

- **PDF** is the browser's "Save as PDF" from the print view; page numbers come from the browser's "Headers and footers" option. There is no server-generated PDF.
- Detail reports list at most **5,000 rows**; beyond that the page, CSV and workbook say the report is incomplete and ask to narrow the period or filters.
- Reports read live records, so a past period's figures change if one of its invoices or payments is voided later (the voided record drops out of its original period). Adjustment reversals and cashbook reversals are dated when they are made.
- Pre-existing (Stages 5–9): list pages and some forms accept an impossible date such as 2026-02-30 in the URL or a tampered form, which PostgreSQL then rejects with an error page. The Stage 10 period parser rejects such dates; the older parsers can get the same check in a later stage.
- Report views and exports are not written to the audit log.

---

## Receipt printing and Excel export (requested after Stage 9)

### Completed functionality

| Feature | What works |
|---|---|
| **Shop receipt** (`/deliveries/[id]/receipt`, "Print receipt" on every delivery and in the lists) | The owner's design: business name, INVOICE, invoice no. and date (dd/mm/yyyy), "Invoice to" (shop, owner, address, phone), Item / Qty-Unit / Unit Price / Retail Price / Total, TOTAL, Amount Paid, Outstanding Balance, signature line with name, title and phone, footer ("Thank you!"). Sinhala product names first, English fallback. **80 mm** (five columns) and **58 mm** (two-line items) layouts; the width is chosen in Settings and can be switched per device. VOID stamp on voided invoices. No buying price, batch, cost or profit. |
| **Printing** | **Print**: the print dialog with the page sized exactly to the receipt (no margins), for a printer installed on the computer or phone. **Bluetooth printer**: Chrome / Edge connect to a BLE ESC/POS printer chosen in the browser's dialog; the receipt is drawn as an image at printer resolution (384 / 576 dots) so Sinhala prints correctly, and sent as ESC/POS raster with progress; the printer is remembered for the session. **Share image**: the same PNG to the printer's app (Android share sheet) or saved. |
| **Business profile** (`/settings`) | Business name, address, phone, email, registration no., footer note, signatory name and title, receipt paper width, shop margin on the A4 invoice. Validated on the server, audited. Used by the receipt, the A4 invoice, payment receipts and vouchers. |
| **Excel export** ("Excel" on `/reports` and `/inventory/reports`) | Every financial report (profit and loss, gross profit, sales and collections, shop outstanding, shop statement, shop payments, adjustments, supplier outstanding and payments, purchases and payments, expenses, cashbook) and every stock report (current, batch-wise, movements + totals sheet, low, out, valuation + category and supplier sheets), with the page's filters. Numbers, money, quantities and dates are real Excel values with formats; bold header and totals; frozen header. Owner login required. |

### Database changes

Migration **`20261223230000_business_profile`** (additive, verified on a throwaway schema, used by the e2e runs, **applied to the live database** on 2026-12-23): `business_settings.signatory_name`, `signatory_title`, `receipt_paper_mm` (default 80, CHECK 58 or 80), CHECK business name not blank.

### Code

| Module | Purpose |
|---|---|
| `lib/printing/receipt-data.ts` | Shop-facing receipt model from the customer invoice (design fields only) |
| `components/deliveries/thermal-receipt.tsx`, `receipt-printer.tsx` | HTML receipt (58/80 mm) and the print / Bluetooth / share controls |
| `lib/printing/receipt-canvas.ts` | Draws the receipt at printer resolution with the page fonts (Sinhala shaped by the browser) |
| `lib/printing/escpos.ts`, `bluetooth.ts` | ESC/POS raster encoder (pure, unit-tested) and Web Bluetooth sender |
| `lib/settings/*`, `components/settings/*`, `/settings` | Business profile |
| `lib/export/xlsx.ts`, `report-export.ts`, `/api/export/report` | Excel writer (fflate zip) and report-to-workbook export |
| Dependency | `fflate@0.8.4` (zip, no dependencies) |

### Tests

| Check | Result |
|---|---|
| `npm run test:unit` | **Pass: 103/103** (10 new: ESC/POS bit packing, bands, feed and chunking; Excel columns, dates, escaping, styles, sheet names, file names; receipt data and its privacy) |
| `npm run test:e2e` | **Pass: 135/135** in a full run (6 new) |

The 6 new tests (`tests/e2e/receipts.spec.ts`): business profile saved (and a blank name refused); the 80 mm receipt matches the design field by field, contains no internal data, is exactly 80 mm wide, prints alone, and its PDF embeds the Sinhala font; 58 mm layout, remembered after reload, and the shared image is 384 dots wide; **Bluetooth printing end to end against a simulated printer** (exact ESC/POS reset, raster header for 576 dots and feed bytes); Excel downloads of shop outstanding and stock valuation equal SQL totals; export requires login.

### Remaining

- **Bluetooth** works with **BLE** ESC/POS printers in Chrome / Edge (Android, Windows, macOS). Safari/iOS and Firefox don't support Web Bluetooth; Classic-Bluetooth-only printers: use Print (printer installed) or Share image to the printer's app. In the future Android APK, Bluetooth needs a native plugin.
- The exact model of your printer wasn't given; most 58/80 mm portable printers accept ESC/POS raster. If yours needs a different setting (e.g. smaller chunks or a cutter command), it's one line in `lib/printing/bluetooth.ts` / `escpos.ts`.

---

## Stage 9 summary: Payments and financial management

### Completed functionality

| Feature | What works |
|---|---|
| **Financial overview** (`/payments`) | Period filter (default this month). Shops owe (now), collected from shops (period, cash not sales), we owe suppliers (now), net profit (period). Shop receivables: total outstanding, unpaid / partially paid / fully paid invoices, collections, balance reductions and increases. Supplier payables: outstanding, unpaid and partially paid purchases, payments. Profit: sales, batch COGS, gross profit, discounts, bad debts, expenses, net profit. Cash flow from the cashbook. Expenses by category. |
| **Shop balances** (`/payments/receivables`) | Every shop: invoiced, paid, increases, reductions, outstanding, open items, last payment; search, owing / fully-paid filter, sorting, pages; record payment and adjust actions. |
| **Shop account** (`/payments/shops/[id]`) | Summary, outstanding invoices oldest first, payment history, adjustment history, all invoices with their balances; **printable statement** for any period (opening, every invoice / payment / adjustment with running balance, closing). |
| **Record shop payment** (`/payments/collect`) | Choose the shop (owing shops first), tick one or more invoices or balance increases, amount per item, "apply amount oldest first", "pay everything", date, method (cash, bank transfer, card, cheque, other), reference, notes; live balance after; review and confirm. Partial and multiple payments per invoice. |
| **Shop payments** (`/payments/received`) | History with search, shop, method, status and date filters; detail (what it paid, still due, shop balance); **void with reason**; printable **payment receipt** (no costs or profit). |
| **Balance adjustments** (`/payments/adjustments`) | **Adjust outstanding balance** from the shop page, shop balances or shop account: reduce or increase; discount, bad-debt write-off, correction (either way), other; amount, date, mandatory reason, notes; preview of before → after and which invoices a reduction applies to; confirmation. History with filters; detail with balance before/after; **reverse** (once); printable credit/debit note. |
| **Supplier balances and payments** (`/payments/payables`, `/payments/suppliers/[id]`, `/payments/pay-supplier`, `/payments/supplier-payments`) | Supplier-wise purchases, paid, credits, outstanding, last payment; supplier account; pay over one or more purchases (full or partial); history; void; printable **payment voucher**. Supplier page links to its account. |
| **Expenses** (`/expenses`) | Record with category, description, amount, date, method, payee, reference, notes; list with search, category, method, status and date filters, total and per-category totals; void with reason. **Categories** page: add, activate/deactivate, "Add suggested categories". |
| **Cashbook** (`/payments/cashbook`) | Every money-in / money-out entry with reference, type, related shop / supplier / category, method, running balance; filters; manual opening balance, owner contribution and owner drawing (reversible). |
| **Reports** (`/reports`) | Profit and loss, gross profit (by product or shop), sales and collections, shop outstanding, shop statement, shop payments, balance adjustments, supplier outstanding, supplier payments, purchases and payments, expenses, cashbook; date, shop, supplier, method, adjustment type, category filters; print / PDF. |
| **Elsewhere** | Shop pages: record payment, adjust balance, account link; balances everywhere (shops list, delivery form, dashboard) now include balance adjustments; delivery voids respect payments and reductions. |

### Calculation rules

- **Shop outstanding** = Σ invoice (total − paid − reductions applied) + Σ increase (amount − paid − reductions applied) = invoices − payments + increases − reductions. Computed from records on every read.
- **Invoice status:** Paid when paid + reductions ≥ total, Partially paid when > 0, else Unpaid (database CHECK).
- **Supplier outstanding** = ordered/received purchase totals − payments − GRN credits.
- **Gross profit** = Σ line totals − Σ line cost snapshots (batch buying prices) of POSTED deliveries in the period.
- **Net profit** = gross profit − discounts − bad debts written off − operating expenses. Corrections are shown, not counted. Supplier payments and collections are cash, not profit.
- **Cash** = cashbook only: shop payments in; supplier payments and expenses out; reversals opposite. Adjustments, invoices, purchases and GRNs never create cash entries.

### Database changes

Migrations **`20261223220000_payments_finance`** and **`20261223220100_payments_finance_series`**, additive only, verified on a throwaway schema (apply cleanly after the six existing migrations, no difference from `schema.prisma`) and used by every e2e run. **Applied to the live database** on 2026-12-23 after approval (`db:check`: 9 migrations, 32 tables).

| Change | Purpose |
|---|---|
| New table `shop_balance_adjustments` (+ enums `shop_adjustment_type`, `balance_direction`) | Manual increases / reductions with SBA number, type, direction, amount, balance before/after, reason, notes, reversal link, request id; an increase carries paid/adjusted caches as a receivable item |
| New table `shop_adjustment_allocations` (append-only) | How each reduction was applied to invoices or increases |
| `customer_payment_allocations.balance_adjustment_id` (+ `delivery_id` now optional, CHECK exactly one) | Payments can settle balance increases as well as invoices |
| `request_id UUID UNIQUE` on `customer_payments`, `supplier_payments`, `expenses`, `cashbook_entries` | A resubmitted form records once |
| `expenses.notes`; CHECK payee not blank | Expense notes |
| CHECKs and trigger `guard_shop_adjustment_change` | Balance before/after consistent and never negative; discounts and write-offs only reduce; reversal links; adjustments never deleted or rewritten |
| `document_type` value `SHOP_ADJUSTMENT` + series `SBA` | Adjustment numbers `SBA-YYYY-NNNNNN` |

`db:check` now expects 9 numbering series. Payments, allocations, supplier payments, expenses and the cashbook use the approved Stage 1 tables. Nothing was removed or rewritten.

### Server code

| Module | Purpose |
|---|---|
| `lib/finance/shop-actions.ts` | `createShopPayment`, `voidShopPayment`, `createShopAdjustment`, `reverseShopAdjustment` (shop row locked, audited) |
| `lib/finance/other-actions.ts` | Supplier payments and voids, expenses and voids, expense categories, manual cashbook entries and reversals |
| `lib/finance/posting.ts` | Locks, open items, item cache updates, cashbook entries and reversals |
| `lib/finance/queries.ts`, `reports.ts` | Balances, accounts, statements, lists, cashbook with running balance, overview, 12 reports |
| `lib/finance/rules.ts`, `validation.ts` (pure) | Statuses, oldest-first allocation, statement, profit classification; payment, adjustment, expense and cashbook validation |

### Tests

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | **Pass** |
| `npm run build` | **Pass** |
| `npm run test:unit` | **Pass: 93/93** (14 new: statuses, oldest-first reductions, statement balances, profit and loss, payment and adjustment validation, expenses and cashbook) |
| `npm run test:e2e` | **Pass: 129/129** in a full run (18 new finance tests); the finance spec also passes with screenshots on |

What the 18 finance tests (`tests/e2e/settlements.spec.ts`) cover against real PostgreSQL:

1. **Shop balances** from invoices; account page with open items oldest first.
2. **Partial payments:** Rs. 4,000 then Rs. 3,000 on a Rs. 10,000 invoice; both kept; status Partially paid; Rs. 3,000 due; two cashbook entries.
3. **One payment over two invoices** (apply oldest first): both invoices Paid, the third untouched, **one** cashbook entry; printable receipt with amounts and balance due, no internal data; PDF.
4. **Overpayment refused** in the form and on the server (request tampered in transit).
5. **Resubmitted payment** recorded once.
6. **Discount** 4,000 → 3,000 applied to the oldest open invoice; **no cash entry**; invoice total unchanged.
7. **Increase** 3,000 → 3,500 (payable like an invoice, then paid), **bad-debt write-off** → 2,800; every adjustment's type, direction, before and after checked; reduction below zero refused.
8. **Reversal:** two people reverse at once, one succeeds; the reduction is undone on the same invoice; the original stays; a paid increase can't be reversed.
9. **Statement:** every invoice, payment and adjustment with running balance to the correct closing balance.
10. **Delivery void blocked** while a reduction is applied to its invoice.
11. **Concurrent payment and adjustment** on the same shop: exactly one succeeds; balances stay valid.
12. **Payment void:** invoice outstanding again, cashbook reversal, once.
13. **Supplier payments:** partial, full, over two purchases; statuses; voucher; one money-out entry each.
14. **Supplier payment void** once; supplier page history.
15. **Expenses:** suggested categories, two expenses, void, filters, totals.
16. **Cashbook:** opening balance; totals and running balance equal SQL; one entry per payment, no duplicates.
17. **Overview and reports equal SQL:** sales, COGS, gross and net profit, discounts, bad debts, expenses, collections, receivables; profit and loss, shop outstanding, adjustments, gross profit and statement reports.
18. **Login and phone layout** for the finance pages.

All Stage 2–8 tests still pass.

### Remaining work and known limitations

- **No customer advances or credit balances:** a payment can't exceed what is outstanding and a reduction can't take a balance below zero (FR-PAY-08). An advance-payment feature would need approval.
- **Reductions are applied oldest first** automatically; choosing specific invoices for a discount could be added.
- **No bank / cash account split** in the cashbook (not in the SRS).
- **Excel export** of reports and the **58 / 80 mm receipt layouts** (design to be supplied) are later stages; print / PDF works now.
- **Business details on receipts** still come from Settings (no edit screen until a later stage).
- One full run hit a transient "connection terminated" from the Neon connection pool between this machine and the database; it passed on re-run and in the full suite. Worth watching if it recurs in production.

---

## Stage 8 summary: Shop deliveries and invoices

### Completed functionality

| Feature | What works |
|---|---|
| **Deliveries** (`/deliveries`) | Tiles from live data: sales this month (invoices, period), gross profit this month with cost of goods and margin (owner only), outstanding from shops, voided this month. List: invoice, shop, date, products, quantity, total, payment status, delivery status; search (invoice number, shop); shop, status, payment and date filters; pages; print and open actions. |
| **New delivery** (`/deliveries/new`) | **Shop:** search active shops (name, owner, town, phone); shows contact, address and the real outstanding balance; "+ New shop" returns to the delivery. **Products:** search English, Sinhala or code; only active products with stock; image, code, total available, batch count; several products per delivery. **Batches:** every batch with stock listed separately (reference, buying price, recommended price, available, supplier, received date, purchase), nothing pre-selected; tick one or several batches of the same product, each with its own quantity, selling price and shop retail price. **Live figures** per batch allocation (line total, cost at that batch's price, gross profit and margin, shop margin) and for the invoice; price warnings (below cost, below recommended, retail below selling price). **Payment received now** (0 to total). **Review dialog**, then confirm. |
| **Delivery page** (`/deliveries/[id]`) | Owner view: shop snapshot, invoice totals (paid, outstanding, payment status, shop potential profit), cost and profit card, **one row per batch allocation** with buying price, selling and retail price, line total, cost, profit and margin; payments; stock movements; notes. Actions: shop invoice, void (reason), copy to new delivery (after void). |
| **Shop invoice** (`/deliveries/[id]/invoice`) | Business details, invoice number and date, shop details, **Sinhala product names** (English fallback), quantity, selling price, retail price, estimated margin per unit, amounts, subtotal, total, amount paid, outstanding, payment status, note, signature areas, VOID stamp. **Print / PDF** (A4, app chrome hidden). Never shows buying prices, batches, suppliers, cost, profit or internal notes. |
| **Invoices** (`/invoices`) | Invoice register: total, paid, outstanding, payment and delivery status; the same filters plus **product** (history by product). |
| **Shops** | Shop page: "New delivery", **delivery history** (invoice, date, products and quantities, total, payment status, amount due) and "All invoices for this shop". |
| **Corrections** | Void returns every quantity to **its original batch**, voids the payment taken at delivery (with a cashbook reversal) and keeps the invoice marked VOID; a second void is refused. "Copy to new delivery" re-creates it for correction. |
| **Elsewhere** | Product page links to its invoice history; inventory movements link each delivery; the dashboard already reads these invoices. |

### Calculations (per batch allocation, never averaged)

- Line total = round(quantity × selling price, 2); cost = round(quantity × **that batch's** buying price, 2); gross profit = line total − cost.
- Shop potential profit = round(quantity × (retail − selling price), 2), labelled an estimate on the invoice.
- Invoice total, COGS and shop potential profit = sums of the lines; outstanding = total − paid − adjustments.
- Same exact BigInt arithmetic in the browser and on the server; the server recalculates everything; PostgreSQL CHECKs verify every line. Negative values (loss, negative shop margin) round like PostgreSQL.

### Database changes

Migration **`20261223210000_deliveries_invoices`**, additive only, verified on a throwaway schema (applies cleanly after the five existing migrations, no difference from `schema.prisma`) and used by every e2e run. **Applied to the live database** on 2026-12-23 after approval (`db:check`: 6 migrations, 30 tables).

| Change | Purpose |
|---|---|
| `deliveries.request_id UUID UNIQUE` (nullable) | A resubmitted delivery form opens the existing invoice instead of delivering twice |
| UNIQUE `delivery_lines (delivery_id, batch_id)` | A batch appears once per invoice (two batches of one product are two lines) |
| Trigger `delivery_lines_append_only` | Invoice lines are never edited or deleted |
| Trigger `deliveries_guard` + function `guard_delivery_change()` | Posted invoices can't be deleted; number, shop, date, snapshots, totals and note can't change; a voided invoice can't be reinstated |
| CHECK `deliveries_shop_name_snapshot` | The invoice always names the shop |

Everything else reuses the approved Stage 1 tables (`deliveries`, `delivery_lines`, `customer_payments`, `customer_payment_allocations`, `cashbook_entries`, the `INV` and `RCPT` number series). No table was removed or rewritten.

### Server code

| Module | Purpose |
|---|---|
| `lib/deliveries/actions.ts` | `createDelivery` (one transaction: lock batches, validate, number, invoice + lines, `moveStock(DELIVERY_OUT)`, payment, audit), `voidDelivery`, shop/product/batch search actions |
| `lib/deliveries/queries.ts` | Lists, summary tiles, owner detail, **`getCustomerInvoice` (shop-facing columns only)**, form context and copy-from-voided, shop history |
| `lib/deliveries/posting.ts` | Payment at delivery (RCPT + allocation + cashbook IN) and its reversal |
| `lib/deliveries/rules.ts`, `validation.ts` (pure) | Allocation figures, totals, margins, price warnings, Sinhala display name, shop-invoice rows, void rule; full server validation |

### Tests

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | **Pass** |
| `npm run build` | **Pass** |
| `npm run test:unit` | **Pass: 79/79** (21 new for deliveries; signed rounding added to the decimal tests) |
| `npm run test:e2e` | **Pass: 111/111** in two full runs (12 new delivery tests); the delivery spec also passes with screenshots on |

What the 12 delivery tests (`tests/e2e/sales.spec.ts`) cover, against real PostgreSQL with stock received through GRN rows:

1. **Search:** shops by town; inactive shops not offered; products by **English, Sinhala and code**; inactive products and products without stock never offered.
2. **Multi-batch invoice:** Sunlight Soap from **two batches at different buying prices** (100 and 120), each ticked manually, at different selling prices, plus three more products (one in kg). Per-batch cost and profit (Rs. 1,000 / Rs. 1,200; never averaged), decimal rounding (2.5 kg × 333.33 = Rs. 833.33), invoice total Rs. 5,918.33, COGS Rs. 4,401.25, profit Rs. 1,517.08, shop margin Rs. 881.68; quantity checked per batch; partial payment.
3. **Database after confirming:** invoice row and snapshots, five lines with their own cost snapshots, **only the chosen batches reduced** by exactly the delivered quantity, five DELIVERY_OUT movements with correct balances, payment + allocation + cashbook entry, audit record; the inventory ledger links the invoice.
4. **Shop invoice:** Sinhala names with English fallback, prices, totals, paid and outstanding, estimated margin; **the HTML and page data contain no batch, supplier, buying price, cost, profit or internal note**; Noto Sans Sinhala loaded; print layout; PDF with the Sinhala font embedded.
5. **History:** renaming the product and shop doesn't change the invoice; the database refuses edits and deletes of posted invoices and lines.
6. **Server validation:** a request tampered on the wire (quantity 999) is refused; nothing changes.
7. **Resubmission:** a replayed request creates no second invoice and takes stock once.
8. **Concurrency:** two users deliver 15 from a batch holding 20 at the same time: one invoice, the other is told only 5 are left; stock never negative.
9. **Void:** two users void at once: one succeeds, the other is refused; every quantity returns to its original batch (DELIVERY_REVERSAL), payment voided with a cashbook reversal, lines kept.
10. **Correction:** voided invoice shows VOID; "Copy to new delivery" re-creates it and it can be confirmed.
11. **Lists and history:** delivery and invoice filters, history by product, shop history and outstanding balance, tiles equal SQL; new shop from the delivery form.
12. **Access and phone layout** of every delivery page.

All Stage 2–7 tests still pass.

### Remaining work and known limitations

- **Business details on the invoice** come from Business Settings, which has no edit screen until Stage 12; until then the invoice header shows "Retail Distribution" with no address or phone.
- **PDF** is the browser's Print → Save as PDF (Sinhala shaped correctly, font embedded). A one-click server-generated PDF file and Android share come later (decision T57).
- **Later payments**, payment allocation across invoices, invoice adjustments (discounts, write-offs, returns credit) and the shop account view are Stage 9. Until then a delivery can be voided only if its only payment was the one taken at delivery.
- **No invoice-level discount or extra charges** at delivery (not in the SRS; discounts will be invoice adjustments).
- **Partial returns** from a shop (some items back) aren't built: the SRS lists returns policy as "to be approved". Today the whole delivery is voided and re-issued.

---

## Stage 7 summary: Inventory and batch management

### Completed functionality

| Feature | What works |
|---|---|
| **Overview** (`/inventory`) | Tiles from live data: active products, stock on hand, stock value at cost, batches in stock (+ depleted / awaiting receipt), low-stock and out-of-stock counts. A **ledger check** line (every batch's quantity matches its movements). Stock alerts card, recent movements, and the **product stock list**: search (English, Sinhala, code), category, stock status (in / low / out), product status, sorting (name, quantity, value) and pages. Empty states throughout. |
| **Product stock** (`/inventory/products/[id]`) | Available quantity, value, batches in stock, reorder level (**Set reorder level** dialog), every batch (supplier, purchase, received date, accepted, remaining, buying and recommended price, value, status), recent movements. |
| **Batches** (`/inventory/batches`, `/[id]`) | Reference, product, supplier, purchase, GRN(s), received date, original (accepted) and remaining quantity, buying price, value, status (In stock / Depleted / Awaiting receipt / Voided). Search by batch, product, code, purchase or GRN number; supplier, status and received-date filters; sorting; product filter chip. Batch page: ordered → received → accepted → remaining, prices, **each GRN receipt** (received / damaged / rejected / accepted), full **movement ledger** with reconciliation. |
| **Movement history** (`/inventory/movements`) | Every increase and decrease: date and time, type (GRN receipt, GRN void, adjustment increase/decrease, shop delivery, delivery void), reference (GRN / ADJ / invoice, linked), product, batch, **before → change → after**, reason, user. Search; type, product, batch and date filters. |
| **Stock adjustments** (`/inventory/adjustments`, `/new`, `/[id]`) | Choose a product, then **manually choose the batch** (nothing pre-selected), increase or decrease, quantity, reason, date, mandatory explanation; live before → after preview with value at cost; **review dialog** before saving. Decreases can't exceed the batch; loss reasons can't add stock. Detail page with **Reverse adjustment** (new linked adjustment). List with search, direction, reason and date filters. |
| **Low stock** (`/inventory/low-stock`) | Active products that are low or out, most urgent first, with current quantity, reorder level and an inline **Set level** action. Inactive products never alert. |
| **Reports** (`/inventory/reports`) | Current stock, batch-wise stock, stock movements (period and type, with totals per type), low stock, out of stock, **stock valuation** (by product, category and supplier). Filters by category / supplier / period; **Print / PDF**; marked internal because they show buying costs. |
| **Stage 8 readiness** | `listSelectableBatches` / `fetchSelectableBatches`, `<BatchSelector>` and `moveStock(DELIVERY_OUT)`; see the hand-off in IMPLEMENTATION-PLAN.md. |
| **Elsewhere** | Products list and dashboard use the same stock-status and valuation rules; product page links to its batches and movements; GRN void rule refined (T43). |

### Calculation rules

- **Available stock** (per product) = Σ `remaining_quantity` of ACTIVE batches. Nothing else stores stock.
- **Stock value** = Σ per batch `ROUND(remaining × batch unit cost, 2)` (FR-STK-07); never selling prices.
- **Status:** Out of stock = 0; Low stock = 0 < available ≤ reorder level; else In stock (active products only).
- **Ledger:** for every batch, Σ `stock_movements.quantity_change` = `remaining_quantity`, and each movement's `balance_after` follows the previous one (checked on screen and in tests).
- **Adjustment:** remaining ± quantity, never below 0; `initial_quantity` (accepted through GRNs) is never changed.

### Database changes

Migration **`20261223200000_inventory_adjustments`**, additive only, verified on a throwaway schema (applied cleanly after the four existing migrations, no difference from `schema.prisma`) and used by the whole e2e run. **Applied to the live database** on 2026-12-23 after approval (`db:check`: 5 migrations, 30 tables).

| Change | Purpose |
|---|---|
| `stock_adjustments.request_id UUID UNIQUE` (nullable) | One-time form id: a resubmitted adjustment can't change stock twice |
| Index `stock_movements(movement_type, movement_date)` | Movement report / filters by type and period |
| CHECK `stock_adjustments_reason_direction` | Damaged / expired / lost / returned can only decrease stock |

Everything else reuses the approved Stage 1 tables (`stock_batches`, `stock_movements`, `stock_adjustments`, `products.minimum_stock`, the `ADJ` number series). No tables were removed or rewritten.

### Server code

| Module | Purpose |
|---|---|
| `lib/inventory/posting.ts` | `moveStock()`: the one way to change stock (conditional UPDATE + movement, same transaction); `lockBatch()`; `InsufficientStockError` |
| `lib/inventory/actions.ts` | `createStockAdjustment`, `reverseStockAdjustment`, `setReorderLevel`, `fetchSelectableBatches` (all session-checked, audited) |
| `lib/inventory/queries.ts` | Summary, product stock, product inventory, batches, batch detail, movements, adjustments, selectable batches, reports |
| `lib/inventory/rules.ts`, `validation.ts` (pure) | Stock status, batch state, movement kinds, reasons by direction, reversal and GRN-void rules; adjustment and reorder-level validation |

### Pages and components

- Pages: `/inventory` (+ section tabs layout), `/inventory/products/[id]`, `/inventory/batches`, `/inventory/batches/[id]`, `/inventory/movements`, `/inventory/adjustments`, `/inventory/adjustments/new`, `/inventory/adjustments/[id]`, `/inventory/low-stock`, `/inventory/reports`
- Components (`components/inventory/`): `inventory-nav`, `parts` (quantities, stat tiles, movement table), `batch-selector`, `adjustment-form`, `reverse-adjustment`, `reorder-level-dialog`, `print-button`; `StockStatusBadge`, `BatchStateBadge`

### Tests

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | **Pass** |
| `npm run build` | **Pass** (10 inventory routes) |
| `npm run test:unit` | **Pass: 58/58** (20 new: stock status, batch states, movement kinds, adjustment validation (quantities, units, reasons, dates, batch state, request id), reorder levels, reversal and GRN-void rules) |
| `npm run test:e2e` | **Pass: 101/101** with screenshots (15 new inventory tests); a second full run without screenshots: **99/99** |

What the 15 inventory tests (`tests/e2e/stock.spec.ts`) cover, against real PostgreSQL, with stock entering only through GRNs confirmed in the UI:

1. **GRN stock appears in inventory** as **separate batches at their own buying prices**; damaged/rejected excluded (40 received, 3 not accepted → 37); product total 67 kg, value Rs. 12,551.00.
2. **Partial GRNs:** a second GRN adds 8 kg to the same line's batch; the batch shows ordered 50, received 48, accepted 45, both receipts and a reconciled ledger.
3. **Batch list** search (batch, GRN number), supplier, status, date and product filters.
4. **Manual decrease** on the chosen batch only (no pre-selection): 30 → 25, received quantity untouched, movement + audit record, `ADJ-` number.
5. **Manual increase** (count correction) 100 → 103 without changing the accepted quantity.
6. **Invalid adjustments rejected** (no batch, fractions for pieces, more than available, missing reason/explanation; increase reasons limited); **database refuses** negative stock, edited movements and loss-reason increases.
7. **Resubmission** of the same form adjusts once.
8. **Concurrency:** two users take 60 of 103 at once → exactly one succeeds, the other is told "Only 43 available"; no overselling.
9. **Reversal** restores 25 → 30 through a linked REVERSAL adjustment; can't be reversed twice.
10. **Movement history complete:** 6 movements for Sugar in order with before/after; filters; every batch reconciles.
11. **Low / out-of-stock alerts** from real quantities and reorder levels; inactive products excluded; reorder level edits (whole units enforced).
12. **Batch selection:** depleted batches can't be chosen for decreases, ordered-but-unreceived batches are never offered; a GRN whose stock left its batch can't be voided.
13. **Overview figures** equal SQL computed from the database (products, value, batches, low, out, ledger check); category / status / Sinhala search.
14. **Reports:** valuation total = SQL; batch-wise and current stock totals Rs. 8,468.75; low/out lists; movement totals; print layout and PDF.
15. **Access and phone layout** for every inventory page.

Stage 2–6 tests all still pass (one GRN test now simulates used stock with a proper adjustment + movement instead of editing the batch directly).

### Remaining work and known limitations

- **Batch granularity** follows the SRS (one per purchase line; decision T38). If you want a separate batch for every GRN receipt instead, that is a schema redesign to approve first.
- **Supplier returns** are recorded as stock decreases only; the supplier credit belongs to the Payments stage.
- **Expiry dates and stock transfers** are not in the SRS and were not built.
- **Excel export and server-side PDF** for reports come with the Reports stage; Print → PDF works now.
- The e2e database's dashboard fixture seeds two batches without movements, so the overview's ledger check (correctly) flags them there; real data always goes through `moveStock()`.

---

## Stage 6 summary: Goods Received Notes (GRN)

### Completed functionality

| Feature | What works |
|---|---|
| **GRN list** (`/grn`) | GRN number, purchase (linked), supplier, received date and time, products, received and accepted quantities, status, created date. Search by GRN number, purchase reference or delivery note; filters for supplier, status and received-date range; pagination; card layout on phones; empty states. |
| **Receive goods** (`/grn/new`) | Choose from **eligible purchases only** (Ordered / Partially received with something outstanding), searchable; or open it from the purchase's **Receive goods** button. Shows supplier details, and per product the ordered, previously received and **remaining** quantities, buying price and batch. You enter **received now**, **damaged** and **rejected**; the form shows the accepted quantity and value live (exact decimals). Also: **Receive all remaining**, a per-line discrepancy note, **"No more will be delivered"** (close a short line), the received date and time, the supplier delivery note and notes. A confirmation dialog summarises what goes into stock. |
| **Stock** | Only **accepted** quantity goes into that purchase line's batch (initial + remaining; batch becomes ACTIVE), with one **GRN_RECEIPT** movement per line (accepted quantity, balance after, received date, unit-cost snapshot). Damaged and rejected goods are recorded but never stocked. |
| **Purchase integration** | The received (and closed) quantities update the purchase lines, and the status is recomputed: Ordered → Partially received → Received. Several GRNs per purchase work. A purchase is never marked fully received while anything is outstanding. |
| **Supplier balance** | The value of damaged and rejected goods (optional, on by default) and of closed shortfalls is deducted from the payable as purchase adjustments, **capped at what is still owed**; any excess is flagged for the Payments stage. |
| **GRN document** (`/grn/[id]`) | Business name, GRN number, purchase and supplier bill references, delivery note, supplier details, received date and time and person. Per product: English and **Sinhala** names, code, batch, ordered, received, accepted, damaged/rejected, short (closed), unit price and accepted value; totals; notes and discrepancies; supplier-balance deductions; three signature areas. **Print / PDF** (app chrome hidden). Internal only: no selling prices or profit. |
| **Void** | With a reason: reverses stock (only if it's still in the batch), received/closed quantities and deductions; the purchase status is recomputed and the document is marked VOID. Refused if stock from the GRN has already been used. |

### Stock calculation rules

- **Available stock** of a product = Σ `remaining_quantity` of its ACTIVE batches (unchanged rule, now fed by GRNs).
- **Per GRN line:** received = accepted + damaged + rejected; short = outstanding − received (both DB CHECKs).
- **Stock change** = +accepted (GRN_RECEIPT) or −accepted on void (GRN_REVERSAL). Σ movements per batch = remaining (tested).
- **Purchase line:** received + closed ≤ ordered (DB CHECK). A line is complete when received + closed = ordered.

### Database changes

Migration **`20261223170141_grn_receiving`**, applied with `migrate deploy`. It is **additive only**. It was hand-written: Prisma's diff added required columns with no values, so the new required columns are added, **backfilled**, then made NOT NULL. Verified on a throwaway schema to match `schema.prisma` exactly.

| Change | Purpose |
|---|---|
| `goods_received_notes.delivery_reference`, `request_id UUID UNIQUE`, index on `received_at` | Supplier delivery note; one-time submission ID (no double receipts); date filters |
| `grn_lines.unit_cost NUMERIC(14,4)`, `accepted_value NUMERIC(14,2)`, `closes_line BOOLEAN` | Buying-price snapshot per receipt, receipt value, closed-short flag |
| `purchase_lines.closed_quantity NUMERIC(14,3)` | Shortfall that will not be delivered |
| CHECK `purchase_lines_receipt_range` (replaces `purchase_lines_received_range`) | received + closed ≤ ordered: the database-level over-receiving guard |
| CHECKs `grn_lines_accepted_value`, `grn_lines_unit_cost_nonneg`, `grn_lines_close_needs_short`, `grn_delivery_reference_not_blank` | Formula and consistency guards |

The existing GRN, GRN line, stock movement and purchase adjustment tables from the approved Stage 1 schema are reused. **No separate receipt table:** each receipt is a GRN line plus its movement (decision T29).

### Server actions and queries

| Module | Operations |
|---|---|
| `lib/grn/actions.ts` (Server Actions, session-checked) | `confirmGrn(purchaseId)`: one transaction (locks, idempotency, stock, movements, purchase, adjustments, audit). `voidGrn(id, reason)`: guarded reversal. |
| `lib/grn/queries.ts` | `listGrns`, `getGrn` (document data, void eligibility), `listReceivablePurchases`, `getPurchaseForReceiving` |
| `lib/grn/validation.ts` (pure) | `validateGrn`, `outstandingOf` |
| `lib/purchases/rules.ts` | `canReceive`; `deriveReceiptStatus` counts closed quantity; `canCancel` ignores voided GRNs |
| `lib/time.ts` | `zonedLocalToUtc`, `utcToZonedLocal`, `zonedDayRange` (Asia/Colombo wall clock ↔ UTC) |

### Pages and components

- Pages: `/grn`, `/grn/new` (purchase chooser, or `?purchase=` form), `/grn/[id]` (document, print, void)
- GRN components: `components/grn/`
  - `grn-form.tsx`: line entry, live values, close short, confirmation
  - `grn-document.tsx`: printable document
  - `grn-actions.tsx`: Print / PDF, void dialog
- Updated:
  - `GrnStatusBadge`
  - purchase detail: **Receive goods** button, linked GRN list, "closed short" on lines
  - purchase rules and queries
  - success messages

### Tests

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | **Pass** |
| `npm run build` | **Pass** (3 new GRN routes) |
| `npm run test:unit` | **Pass: 38/38** (13 new: GRN quantities, discrepancies, closing short, over-receiving, times, receipt status with closed lines, cancel/receive rules, time-zone conversion) |
| `npm run test:e2e` | **Pass: 86/86** (with screenshot tests): 30 auth + 10 dashboard + 20 master data + 15 purchases + **11 GRN**; a second full run without screenshots: **84/84** |

What the 11 GRN tests (`tests/e2e/receiving.spec.ts`) cover, against real PostgreSQL:

1. **Eligibility:** only ordered purchases with something outstanding are offered; search works.
2. **Partial delivery with damage:** 20 received, 2 damaged, 1 rejected → batch +17 (not 20), one receipt movement, purchase Partially received, Rs. 625.00 deducted, product stock 17, document totals and discrepancy text correct.
3. **Second GRN on the same purchase:** a short line closed and the other line fully received → purchase **Received**; **two separate receipts in one batch**; Rs. 208.33 shortage deducted; outstanding payable Rs. 5,666.67; "Receive goods" disappears.
4. **Over-receiving rejected** by the browser and the server; fully received purchases can't be received again.
5. **Duplicate submission:** replaying the exact form POST creates no second GRN and adds no stock.
6. **Concurrency:** two people receive the last 6 units at once → exactly one GRN succeeds and the other is refused; received = ordered; stock correct.
7. **Void:** stock reversed (−17 reversal movement), received quantity and Rs. 625 deduction reversed, purchase back to Partially received and receivable again.
8. **Void blocked** when a GRN's stock has already been used.
9. **Filters:** GRN number, purchase reference, delivery note, status, supplier, date range.
10. **Printable document:** app chrome hidden in print; Sinhala names; signature areas; no selling prices or profit; **PDF generated** (1-page A4). Visually reviewed.
11. **Access and layout:** login required; no sideways scrolling on a phone.

Stage 2–5 tests all still pass, including purchase status rules now driven by real GRNs.

#### Problems found and fixed during Stage 6

| Problem | Fix |
|---|---|
| Prisma's migration diff added required columns with no values (would fail on existing data). | Hand-written add → backfill → NOT NULL migration, verified against the schema. |
| A failed test made Playwright re-run the purchases spec's `beforeAll`, inserting duplicate suppliers and cascading into unrelated failures. | Fixture inserts are idempotent. |

### Remaining work and known limitations

- **Inventory screens** (Stage 7): batch list, receipt history per batch, stock adjustments, valuation. The data is in place (decision T29 and the hand-off notes in IMPLEMENTATION-PLAN.md).
- **Supplier credits and refunds** (Payments stage): when the deduction for damaged, rejected or short goods exceeds the unpaid balance, the GRN reports the excess but nothing records a refund yet.
- **Draft GRNs** are not supported (decision T28); a GRN is confirmed in one step.
- **Expiry dates** per receipt are not in the SRS and not captured.
- **PDF** comes from the browser's Print → Save as PDF. Server-side PDF with embedded Sinhala fonts arrives with shop invoices (Stage 8).

---

## Stage 5 summary: Purchase management

### Completed functionality

| Feature | What works |
|---|---|
| **Purchase list** | Reference (plus supplier bill number), supplier, date, items (lines and total quantity), **received / ordered** quantity, grand total, purchase status and payment status. Search by reference, supplier bill or supplier name; filters for supplier, status and **date range**; sorting (newest, oldest, largest total, reference); pagination (20 per page); card layout on phones. |
| **Create purchase** | Server-generated reference (`PUR-2026-000001`); date (not in the future); **active** supplier; supplier invoice/reference; notes. **Product search** by English or Sinhala name or code, with the **last buying price suggested** (same supplier first). Several products, each once; quantity, net buying price per unit (4 dp) and recommended selling price; remove lines. **Live exact totals** (line totals, subtotal, grand total). **Save draft** or **Place order** (with optional "amount paid now", method and reference). |
| **Purchase details** | Reference, status and payment badges, supplier card (linked), dates, created-by, notes. Lines with **name, Sinhala name and code snapshots**, ordered and received quantities, buying and recommended prices, line totals and batch number/state. Totals, paid, **outstanding payable**, payments list, related **GRN** section (empty until Stage 6), cancellation details. **Print** (app chrome hidden). |
| **Edit** | **Draft:** everything. **Ordered with nothing received:** lines, prices, supplier and date (empty batches rebuilt; total can't drop below what's paid). **After any receipt:** only supplier reference and notes. **Cancelled:** read-only. |
| **Status management** | DRAFT → ORDERED (place order) → PARTIALLY_RECEIVED → RECEIVED (set only by GRNs, from received quantities) and CANCELLED (with reason). Invalid transitions are refused on the server, with the reason shown in the UI. |
| **Cancel** | Draft: immediate. Ordered: batches voided; the payment made when ordering is **voided** with a **cashbook reversal**. Refused once anything is received, or if a payment also covers other purchases. |
| **Supplier integration** | Each purchase references an existing supplier (inactive suppliers can't be chosen for new orders). Supplier pages show purchase history with status badges, **View all purchases** (filtered list) and **New purchase** (supplier preselected). Payables count only ordered and received purchases, never drafts or cancelled ones. |
| **Dashboard** | Purchases, payables and charts now count ordered and received purchases only. |

### Business rules (all enforced on the server, most also in PostgreSQL)

| Rule | Enforcement |
|---|---|
| Creating or ordering a purchase **never increases stock** | Batches are created with quantity 0 (`PENDING_RECEIPT`); stock is added only by GRNs (decision D1). **Tested**: product stock and dashboard stock value unchanged after ordering. |
| Received can't exceed ordered | `purchase_lines.received_quantity` with DB CHECK `0 ≤ received ≤ quantity` (**tested**: the DB rejects 10.001 of 10). |
| Not "fully received" before every line is complete | `deriveReceiptStatus()`: unit-tested, including "one line complete, another 0.001 short → still partial". |
| Unique references | Atomic counter (`INSERT … ON CONFLICT … RETURNING`) plus a UNIQUE index (**tested**: two simultaneous saves get different references; a duplicate insert is rejected by the DB). |
| Historical names and prices preserved | Line snapshots (**tested**: renaming a product leaves the purchase showing the original name and price). |
| Valid quantities and prices | Quantity > 0 (3 dp; whole numbers for piece-type units); buying price ≥ 0 (4 dp; 0 allowed for free-issue goods); recommended price ≥ 0 (2 dp); one line per product; 1–100 lines; amount paid ≤ total; payment method required when paying. |
| Drafts have no money | DB CHECK `purchases_draft_has_no_money`. |
| Zero-total purchases | A purchase of free-issue goods only (Rs. 0) is "Paid" from the start (**tested**: order and cancel). |
| Atomic operations | Save, place order, edit, cancel: one transaction each, with a row lock on the purchase. |
| Audit | `purchase.create`, `create_and_order`, `update`, `update_and_order`, `order`, `cancel`, `update_details` in `audit_logs`. |

**Discount:** not implemented, as the SRS defines none. The buying price is the **net** unit cost, so subtotal = grand total, and the form says so. See decision T20 in the technical decisions file.

### Database changes

Migration **`20261223095014_purchase_workflow`**, applied with `migrate deploy`; no data lost. Prisma's generated SQL would have dropped and re-created `purchases.status`, so it was **hand-edited** to convert the column in place with explicit value mapping. Before applying it, the migration was verified on a throwaway schema to produce exactly `schema.prisma` (empty diff).

| Change | Purpose |
|---|---|
| New enum `purchase_status` (DRAFT, ORDERED, PARTIALLY_RECEIVED, RECEIVED, CANCELLED); `purchases.status` converted (POSTED → ORDERED, VOIDED → CANCELLED), default DRAFT | Purchase lifecycle |
| `purchase_lines.received_quantity NUMERIC(14,3) DEFAULT 0` | Maintained by GRNs (Stage 6) |
| Index `purchases(status, purchase_date)` | List filters |
| CHECK `purchases_cancel_fields` (replaces `purchases_void_fields`) | Cancellation reason, actor and time present exactly when CANCELLED |
| CHECK `purchases_draft_has_no_money` | Drafts carry no payments or adjustments |
| CHECK `purchase_lines_received_range` | 0 ≤ received ≤ ordered |

The real database had no purchases when this was applied. All other data was untouched.

### Server actions and queries

| Module | Operations |
|---|---|
| `lib/purchases/actions.ts` (Server Actions, each session-checked) | `savePurchase` (create or edit; intent draft/order), `placeOrder` (draft → ordered with optional payment), `cancelPurchase(id, reason)`, `updatePurchaseDetails` (reference/notes), `searchPurchaseProducts` (picker) |
| `lib/purchases/queries.ts` | `listPurchases`, `getPurchase`, `getPurchaseForEdit`, `getPurchaseFormOptions`, `getSupplierFilterOptions`, `getPurchaseFacts` |
| `lib/purchases/posting.ts` (transaction helpers) | `createPendingBatches`, `deleteLinesAndPendingBatches`, `recordPaymentAtPurchase`, `voidPurchasePayments`, `paymentStatusFor`, `refreshReceiptStatus` (for Stage 6) |
| `lib/purchases/rules.ts` (pure) | `canEditLines`, `canEditDetails`, `canPlaceOrder`, `canCancel`, `deriveReceiptStatus`, `COMMITTED_PURCHASE_STATUSES` |
| `lib/purchases/validation.ts` (pure) | `validatePurchase`, `validatePayment` |
| `lib/fixed-decimal.ts` (pure, browser and server) | BigInt fixed-point arithmetic for totals |
| `lib/document-numbers.ts` | `nextDocumentNumber` (PURCHASE, BATCH, SUPPLIER_PAYMENT; reusable for GRN, invoices…) |

### Pages and components

- Pages: `/purchases`, `/purchases/new` (also `?supplier=`), `/purchases/[id]`, `/purchases/[id]/edit`
- Purchase components: `components/purchases/`
  - `purchase-form.tsx`: lines editor, live totals, payment, Save draft / Place order
  - `product-picker.tsx`: combobox search with keyboard support
  - `purchase-actions.tsx`: print, edit, cancel dialog with reason, place-order dialog with payment
  - `purchase-details-form.tsx`: notes and reference only
- Shared: `PurchaseStatusBadge`; `DateFilter` list control; the form hook now passes the clicked submit button (intent); print styles on the app shell
- Updated: supplier detail (history links, status badges), dashboard and supplier queries (committed purchases only), success messages

### Tests

| Check | Result |
|---|---|
| `npm run typecheck` | **Pass** |
| `npm run lint` | **Pass** |
| `npm run build` | **Pass**: 29 page routes (4 new purchase routes), all partial prerender |
| `npm run test:unit` (new) | **Pass: 25/25**: decimal arithmetic (rounding boundaries, large values, no float errors), purchase validation, workflow and receipt-status rules |
| `npm run test:e2e` | **Pass: 73/73** (1 opt-in screenshot test skipped): 30 auth + 10 dashboard + 19 master data + **14 purchases**; a second full run with screenshots: **75/75** |

What the 14 purchase tests (`tests/e2e/purchases.spec.ts`) cover:

- **Create a draft:** English and Sinhala product search, suggested last price, exact totals (24 × 208.3333 = 5,000.00; 1.25 × 480 = 600.00), reference format; DB checked (DRAFT, line totals, **no batches**). The inactive supplier isn't offered.
- **Server validation:** missing supplier and lines, quantity 0, negative and non-numeric prices, decimals for a piece unit, overpayment; nothing saved.
- **Edit draft:** remove a line, add another, totals updated.
- **Place order with a Rs. 2,000 payment:** status Ordered and Partially paid; **2 empty batches**, 1 allocation, cashbook OUT 2,000; **product stock and dashboard stock value unchanged**; payables increased by exactly the unpaid balance.
- **Snapshots:** renaming the product doesn't change the purchase.
- **Edit an order:** a total below the amount paid is rejected; a valid edit rebuilds the batches (new numbers) and stays Ordered.
- **Received purchase:** partial receipt (simulated in SQL until Stage 6) shows "6 / 10" and Partially received; cancel is blocked; only notes and reference are editable; the DB rejects received > ordered.
- **Cancel:** reason required; batches VOIDED, payment VOIDED, cashbook reversal; payables back to the original figure.
- **Free-issue order:** Rs. 0 order placed (Paid) and cancelled.
- **Search and filters:** reference, supplier bill, supplier, status, date range; clear-while-typing race.
- **Pagination:** 25 purchases.
- **Simultaneous saves:** two saves at the same moment get distinct references; a DB duplicate is rejected.
- **Supplier integration:** history, "View all purchases" filter, "New purchase" preselects the supplier.
- **Access and layout:** login required; no sideways scrolling on a phone.

#### Problems found and fixed during Stage 5

| Problem | Fix |
|---|---|
| Prisma's generated migration would **drop** `purchases.status` (data loss if rows existed). | Hand-written in-place conversion; verified to match the schema exactly. |
| A purchase of only free goods (total Rs. 0) failed to save or cancel: the payment status must be "Paid" when nothing is owed. | Payment status is always computed from total, paid and adjusted amounts. |
| **Product search closed unexpectedly** if you typed a new search within 150 ms of adding a product (a stale "close" timer from the previous blur). | Focusing the search box cancels any pending close. |
| Pressing **Clear filters** while a typed search was still pending re-applied that search. | Any change to the search parameter cancels the pending debounced search. |
| Ordering through "Save & place order" didn't re-check that the supplier and products were still active (the detail-page button did). | Both paths enforce it. |
| TypeScript target ES2017 rejected BigInt literals. | Target ES2020 (type-checking only). |
| **After the migration, a running `npm run dev` failed on every purchase query** ("Invalid value for argument `in`. Expected RecordStatus"). The dev server hot-reloaded the new code but kept the Prisma Client instance cached on `globalThis`, built for the old schema. | `lib/prisma.ts` ties the cached client to the `PrismaClient` class it came from: after `prisma generate`, the next reload replaces the stale client automatically (logged as "Prisma Client was regenerated"). Verified on the running dev server without a restart. |

### Remaining work and known limitations

- **Receiving goods** (GRN, Stage 6) is what moves purchases to Partially received / Received and adds stock. Hooks are ready: `received_quantity`, empty batches per line, `refreshReceiptStatus()`.
- **Supplier payments after ordering** (paying the balance later, payments covering several purchases) and **supplier adjustments** are in the Payments stage. Until then, only the payment made when ordering exists, and it's reversed automatically on cancel.
- **Short-closing** a line that will never be delivered is planned with GRNs (see [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md)).
- **Discount** is not a separate field (enter net prices). It can be added as a line discount folded into unit cost if you want it.
- **Print** is a browser print of the detail page; a branded purchase-order PDF isn't in the SRS.
- `CLAUDE.md` doesn't exist in the repository; project guidance lives in `AGENTS.md` and these docs.

---

## Stage 4 summary: Master data management

### Completed functionality

| Module | What works |
|---|---|
| **Products** | List with **search across English name, Sinhala name and code**, filters (category incl. "No category", status), **sorting** (column headers plus a sort menu that also works on phones), **pagination** (20 per page), available stock and a low/out-of-stock badge. **Create / edit** form: English name (required), Sinhala name, product code/SKU, description, category, unit, minimum stock, photo, active status. **Detail page**: all fields, photo, stock (available across active batches, batches with stock), usage counts. **Activate / deactivate** with confirmation. **Delete** only when the product has never been used. |
| **Product images** | Upload, preview, replace, remove, all via a server action to **Cloudinary** (`retail-distribution/products`). The PostgreSQL row stores the secure URL, public ID, width, height, format, size and upload time. Lists and pages request thumbnails at display size from Cloudinary (`c_fill`, `f_auto`, `q_auto`). |
| **Categories** | Tab inside Products: list with search, status filter, sorting, and **product count** per category (with active count). Create and edit in a dialog; activate/deactivate; delete only when no product uses it. |
| **Suppliers** | List (search name, contact, phone, email, registration number; status filter; sorting; purchases count and **outstanding payable**). Create, edit, detail (contact details, registration number, notes, account summary, recent purchases), activate/deactivate, delete only without history. |
| **Shops** | List (search name, owner, phone, email, city, address; **city filter**; status filter; sorting; **outstanding balance** and invoice count). Create, edit, detail (contact details, city, address, internal notes, account summary, recent invoices incl. voided), activate/deactivate, delete only without deliveries or payments. |

The supplier and shop detail pages already read purchases, GRNs, payments, deliveries and balances from the existing tables, so they fill in automatically when the purchasing and delivery modules start writing data.

### Rules and edge cases enforced (server-side)

| Rule | How |
|---|---|
| Duplicate product codes | SKUs are stored trimmed and **upper-case** (DB CHECK), so the existing UNIQUE index is case-insensitive. Pre-check plus unique-violation handling give a field error. |
| Duplicate category names | Case-insensitive check ("Personal care" = "Personal Care") plus the DB unique index. |
| Sinhala text | Every text input is Unicode **NFC-normalised** and trimmed, so Sinhala names typed with different keyboards/IMEs match in search. |
| Historical names preserved | Purchase, GRN and delivery lines keep name snapshots. **Tested**: renaming a product's Sinhala name leaves past invoice lines unchanged. |
| Safe deletion | Products, categories, suppliers and shops are deleted only if nothing references them (checked first, and enforced by `RESTRICT` foreign keys). Otherwise the UI shows why and offers **Deactivate**. |
| Unit changes | A product's unit can't change once it has stock or transactions (it would silently change recorded quantities). |
| Quantities | Minimum stock ≥ 0 with up to 3 decimals; **whole numbers only** for units like Piece/Packet. |
| Inactive records | Inactive categories are hidden from product forms (a product's current category still shows, marked "(inactive)"). Inactive products, suppliers and shops stay in history. |
| Contact data | Email validated and stored lower-case; phone 7–15 digits with `+ ( ) -` and spaces; optional fields stored as NULL, never as empty strings (DB CHECKs). |
| Authentication | Every query and Server Action calls `verifySession()`. **Tested**: a save submitted after the session ended is rejected and redirected to login, and nothing is written. |
| Audit | `product.*`, `category.*`, `supplier.*`, `shop.*` create/update/activate/deactivate/delete actions are written to `audit_logs` with changed fields (before/after). |
| Database errors | Unique and foreign-key violations become friendly messages; anything else is logged on the server and shown as a generic error (never silently ignored). |

### Cloudinary integration

| Item | Implementation |
|---|---|
| Credentials | `CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET` read only in `lib/cloudinary.ts` (`server-only`). **Verified**: none of them appear in the browser bundle. |
| Upload path | Product form → Server Action → `upload_stream` to folder `retail-distribution/products` (configurable via `CLOUDINARY_PRODUCTS_FOLDER`). Stored originals are limited to 1600 px. |
| Validation | Server: ≤ 5 MB and the **actual file content** must be JPEG/PNG/WebP (magic bytes; the name and MIME type are not trusted). Browser: same checks for quick feedback. |
| Phone photos | Before upload, the browser **resizes** photos larger than 1600 px or 1.5 MB and re-encodes them as JPEG, showing "Resized for upload: 12 MB → 1.4 MB". Camera photos therefore stay under the limit and upload quickly on mobile data. |
| Replace / remove | The new image is uploaded first; the DB row is updated in a transaction; the **old asset is deleted only after the DB no longer references it** (FR-PROD-13). If the DB write fails, the just-uploaded asset is deleted (no orphans). |
| Product delete | The image is deleted from Cloudinary after the product row is removed. |
| Body size | `experimental.serverActions.bodySizeLimit = "6mb"` (the default 1 MB is too small for photos). **Tested** with a 1.1 MB upload. |

### Pages and components

**Pages**
- `/products`, `/products/new`, `/products/[id]`, `/products/[id]/edit`
- `/products/categories`
- `/suppliers`, `/suppliers/new`, `/suppliers/[id]`, `/suppliers/[id]/edit`
- `/shops`, `/shops/new`, `/shops/[id]`, `/shops/[id]/edit`
- `app/(app)/not-found.tsx`: friendly "Not found" for deleted or wrong ids

**Reusable components**
- **Lists:** `components/list/list-controls.tsx` (URL-synced search with debounce, filter and sort selects, clear filters) and `list-parts.tsx` (sortable headers, pagination, empty states, list card)
- **Forms:** `components/forms/*`
  - `field.tsx`: label, hint, error and aria wiring
  - `use-form-action.ts`: server validation never wipes typed input
  - `fresh-on-navigate.tsx`: forms start fresh on each visit and get unique field ids
  - `form-alert.tsx`
- **Feedback:** `components/feedback/*` (toasts via sonner, `?notice=` success toasts after redirects, confirmation dialog for any action)
- **Record pages:** `components/master-data/*` (record actions with in-use protection; a config-driven contact form shared by suppliers and shops)
- **Products:** `components/products/*` (product form, image field with resize and preview, Cloudinary-sized product image, category dialog and row actions)
- **Shared:** `components/page-parts.tsx` (page intro, detail header, sub-navigation tabs, detail list, skeletons) and `components/ui/native-select.tsx`
- **Badges:** `ActiveBadge` added to `status-badge.tsx` (icon + label)
- **shadcn:** alert-dialog, dialog, switch, textarea

### Database changes

Migration **`20261223082705_master_data_fields`**, applied with `prisma migrate deploy` (never reset). It is **additive only**: no existing data was touched.

| Change | Purpose |
|---|---|
| `products.description TEXT NULL` | Product description |
| `suppliers.registration_no TEXT NULL` | Business registration number |
| `shops.email TEXT NULL`, `shops.city TEXT NULL` + index `shops_city_idx` | Shop email, city filter |
| CHECK `products_sku_normalized` | SKU trimmed + upper-case → case-insensitive uniqueness |
| CHECKs `*_not_blank` (description, registration_no, email, city) | Optional text is NULL, never `''` |

Reference data unchanged (4 units, 8 numbering series).

### Server operations

All are Server Actions (`'use server'`), each calling `verifySession()` first, validating with Zod, writing an audit row in the same transaction, and revalidating affected pages.

| Area | Operations |
|---|---|
| Products (`lib/master-data/product-actions.ts`) | `createProduct`, `updateProduct`, `setProductActive`, `deleteProduct` |
| Categories (`category-actions.ts`) | `saveCategory` (create/update), `setCategoryActive`, `deleteCategory` |
| Suppliers (`supplier-actions.ts`) | `createSupplier`, `updateSupplier`, `setSupplierActive`, `deleteSupplier` |
| Shops (`shop-actions.ts`) | `createShop`, `updateShop`, `setShopActive`, `deleteShop` |
| Queries (`products.ts`, `categories.ts`, `suppliers.ts`, `shops.ts`) | Paginated lists with search, filter and sort; detail with usage, stock and balances; form options |

### Test results (Stage 4)

| Check | Result |
|---|---|
| `npm run typecheck` | **Pass**: 0 errors |
| `npm run lint` | **Pass**: 0 problems |
| `npm run build` | **Pass**: 28 routes, all partial prerender (static shell + streamed data) |
| `npm run test:e2e` | **Pass: 60/60** on the final run (30 auth + 10 dashboard + 19 master data + 1 opt-in screenshot test); the previous full run was also clean |
| Real `public` data | Untouched (0 products, suppliers, shops, categories; no leftover test schema) |
| Cloudinary | All test uploads went to `retail-distribution/e2e-tests/` and were deleted by the runner (0 assets left) |

What the 19 master-data tests (`tests/e2e/master-data.spec.ts`) cover:

- **Categories:** create, case-insensitive duplicate rejected, deactivate, delete unused, product counts.
- **Product validation:** server errors keep everything typed (name, invalid code, decimal minimum for Piece); a fake `.png` is rejected by the content check; files over 5 MB are rejected.
- **Image resizing:** a 2400×1800 camera-sized photo is resized to JPEG under the limit in the browser.
- **Create:** Sinhala name, lower-case code (stored upper-case), category, description and a 1.1 MB photo. Verified in PostgreSQL, in **Cloudinary** (asset exists in the test folder) and in the audit log.
- **Duplicate code:** a different-case duplicate SKU is rejected.
- **Search and filters:** English, Sinhala (partial, and matching two products), and code; category filter incl. "No category"; clear-then-filter race; category count.
- **Image replace and remove:** the new asset exists and the old one is **deleted from Cloudinary**; removing nulls the DB fields and deletes the asset.
- **History:** editing the Sinhala name of a product with invoices leaves `delivery_lines` snapshots unchanged; the unit is locked and Delete is blocked with a reason.
- **Status and delete:** deactivate, filter inactive, delete unused product (toast, row gone, audit row).
- **Pagination and sorting:** 25 bulk products: page 1 and page 2, header sort descending, sort menu.
- **Suppliers:** validation (email, phone), create (email stored lower-case), edit, search by contact and phone; payable Rs. 4,500.00 for the fixture supplier; delete blocked; deactivate, filter, delete unused.
- **Shops:** required name, create with city and email, edit address, city filter, search by owner; balance Rs. 1,200.00 and invoice history incl. voided; delete blocked; deactivate and activate.
- **Protection:** new pages require login; a save after the session ended is rejected server-side.
- **Layout:** no horizontal scroll on a 390 px phone for all lists and forms; card list on phones.

Visual review (`E2E_SCREENSHOTS=<folder>`): product list, detail and edit; categories; supplier detail; shops; mobile list and form. Reviewing them led to a fix: detail headers now put the actions beside the title.

#### Problems found and fixed during Stage 4

| Problem | Fix |
|---|---|
| Next.js keeps recently visited pages mounted but hidden (React Activity, part of Cache Components). Hidden forms kept **duplicate element ids** (labels could point at the hidden field), and a create form reopened with the **previous entry's values**. | Forms use `useId`-based ids and are keyed by `router.bfcacheId` (fresh on each visit, draft kept on Back/Forward). Tests use visibility-aware locators, as the Next.js docs recommend. |
| With the session gone, the proxy redirected **Server Action POSTs** to the login page; the client then got HTML instead of an action response (console errors). | The proxy lets Server Action requests through; the action's own `verifySession()` redirects properly. |
| Quickly changing a filter right after "Clear filters" could bring the old search back (URL updates are asynchronous transitions). | List controls build on the last requested URL until navigation commits. |
| `usePathname()` in the shared header and sidebar blocked prerendering of dynamic routes like `/shops/[id]`. | The nav highlight and the header title stream in behind Suspense; the nav renders immediately without the highlight. |
| Phone photos (3–8 MB) would be slow on mobile data and often over the limit. Measured here: ~80 KB/s upload to Cloudinary through the VPN. | Browser-side resize before upload. |

### Remaining issues and notes (Stage 4)

- **Units** are managed only through the seed (Piece, Packet, Kilogram, Litre); a units screen belongs to Settings.
- **Search** uses `ILIKE` contains; fine for the SRS target of 1,000 products. A trigram index can be added if lists grow much larger.
- **Supplier / shop duplicates:** names may repeat (two shops can share a name in different towns); there's no "possible duplicate" warning yet.
- **Uploads on this PC** are slow because of the VPN (~1 MB takes ~15 s). Resizing keeps typical photos small, but expect faster uploads without the VPN or from the hosted server.
- **Stage 3 branch:** `feature/dashboard` was never pushed or merged; Stage 4 is built on top of it on branch `feature/master-data`.

---

## Stage 3 summary: Dashboard UI

### Completed features

| Area | What was built |
|---|---|
| Layout | The header now shows the **page title** (as the page's `<h1>`) next to the account menu, on every page. Sidebar with 13 modules and active state (from Stage 2). Responsive: fixed sidebar at 1024 px and up; below that, a slide-out menu. |
| Summary cards (6) | **Total Products** (active, plus inactive count) · **Total Stock Value** (at buying cost, batches in stock) · **Total Sales** (this month, invoice count, today) · **Total Purchases** (this month, count, today) · **Outstanding Shop Payments** (shops and unpaid invoices) · **Supplier Payables** (suppliers and unpaid purchases). Each card links to its module. |
| Monthly Sales chart | Posted sales per calendar month, last 12 months. |
| Monthly Purchases chart | Posted purchases per calendar month, last 12 months. |
| Business Overview | Gross profit (month), collections (month), supplier payments (month), expenses (month), net cash (cashbook), active shops, active suppliers, low-stock count. Labelled "Owner-only figures". |
| Low Stock Products | Top 6 by shortfall, with English and Sinhala names, SKU, available vs minimum with unit, and an "Out of stock" / "Low stock" status. |
| Recent Sales | Latest 5 posted invoices: number, shop, date, amount, payment status. |
| Recent Purchases | Latest 5 posted purchases: number, supplier, date, lines, amount, payment status. |
| Recent Deliveries | Latest 5 recorded deliveries, **including voided ones (marked "Voided")**. |
| Loading states | Every section streams in behind its own `<Suspense>` with a skeleton sized like the real content, so nothing jumps. |
| Empty states | "No transactions recorded yet" notice, plus a per-section empty state ("No sales recorded yet", "No low-stock products", ...). **No sample or invented figures anywhere.** Module placeholders were restyled as empty states. |

**Chart design.** Charts follow the project's data-visualisation rules:
- Single series per chart in one validated hue (blue `#257de0` light / `#338ced` dark), so no legend is needed.
- Columns at most 24 px wide with 4 px rounded tops; solid hairline gridlines; clean axis ticks.
- A tooltip on hover **and** keyboard focus, and a "View as table" view so every value is reachable without hovering.
- The current month's exact figure is shown in the card header.
- Status colours (good / warning / critical) are always paired with an icon and a text label.

### Database queries implemented (`lib/dashboard/queries.ts`)

All queries are **server-only**, and **every exported function calls `verifySession()` itself**. They read only **POSTED** records (voided documents are excluded everywhere) and use the business calendar day in the business time zone (`business_settings.timezone`, default Asia/Colombo). Money is summed in PostgreSQL `NUMERIC` and combined with `Prisma.Decimal`; results are returned as decimal strings.

| Figure | Query |
|---|---|
| Total products | `products` count, `is_active` true / false |
| Stock value (FR-STK-07) | `ROUND(SUM(remaining_quantity × unit_cost), 2)` over `stock_batches` with status ACTIVE and stock remaining (raw SQL) |
| Sales month / today, COGS | `deliveries` aggregate of `total_amount` and `cogs_amount`; `delivery_date` within this month / equal to today |
| Purchases month / today | `purchases` aggregate of `total_amount` by `purchase_date` |
| Outstanding shop payments (SRS 5.2) | Σ(`total_amount − paid_amount − adjusted_amount`) for posted deliveries that are not PAID; distinct shops via `groupBy(shopId)` |
| Supplier payables (SRS 5.2) | Same formula on `purchases`; distinct suppliers via `groupBy(supplierId)` |
| Gross profit (month) | sales − COGS (batch cost snapshots on the invoices) |
| Collections / supplier payments / expenses (month) | aggregate `amount` of posted `customer_payments` / `supplier_payments` / `expenses` by date |
| Net cash | `cashbook_entries` grouped by direction: IN − OUT (reversal rows carry the opposite direction) |
| Low stock (SRS 8.1) | Active products where Σ remaining in ACTIVE batches ≤ `minimum_stock` (no stock counts as out of stock), ordered by shortfall (raw SQL CTE) |
| Recent sales / purchases / deliveries | `findMany` with the narrow fields needed, ordered by business date, then creation time |
| Monthly series | `groupBy` business date over the trailing 12 months, bucketed into calendar months with Decimal sums |

Raw SQL uses `sqlTable()` (`lib/db/sql.ts`) for schema-qualified table names, so it also works in the isolated test schema. All values are bound parameters.

**Security and privacy.** The dashboard is owner-facing and is the only place that shows stock cost and gross profit. The query module is documented as **never to be reused for shop-facing pages** (SRS 5.3). Nothing is cached across requests (no `use cache`), so financial figures are always current. Only display-ready DTOs reach the browser.

### Test and build results (Stage 3)

| Check | Result |
|---|---|
| `npm run typecheck` | **Pass**: 0 errors |
| `npm run lint` | **Pass**: 0 problems |
| `npm run build` | **Pass**: `/dashboard` and all module routes are partial prerender (static shell, streamed data) |
| `npm run test:e2e` | **Pass: 40/40**, three consecutive full runs (30 auth + 10 dashboard) |
| Visual review | Screenshots at 390 px, 820 px and 1440 px reviewed. Two chart label collisions were found and fixed (top tick label overlapping the subtitle; current-month label overlapping a taller neighbouring bar). |

Dashboard tests (`tests/e2e/dashboard.spec.ts`):

- **Empty database:** every card shows a real `0` / `Rs. 0.00`, and every section shows its empty state; no sample data.
- **Recorded transactions:** the tests insert a fixture **into the disposable test schema only** (`tests/e2e/fixtures/dashboard-data.ts`): 2 purchases, 3 deliveries (one **voided**), payments and batches across this month and last month. They then check every figure against hand calculation:

  | Figure | Expected | How it's calculated |
  |---|---|---|
  | Stock value | Rs. 3,583.33 | 10 × 208.3333 + 10 × 150 |
  | Sales this month | Rs. 2,200.00 | voided invoice and last month's sale excluded |
  | Purchases this month | Rs. 1,500.00 | |
  | Receivables | Rs. 1,200.00 | |
  | Payables | Rs. 4,500.00 | 3,000 + 1,500 |
  | Gross profit | Rs. 116.67 | |
  | Collections this month | Rs. 1,000.00 | |
  | Net cash | −Rs. 80.00 | |
  | Low-stock products | 2 | Biscuit out of stock, Soap low; Rice above its minimum |

- **Lists:** correct order and statuses; the voided invoice is absent from Recent Sales but shown as "Voided" in Recent Deliveries.
- **Charts:** bars for the right months with exact amounts, the tooltip on hover and on keyboard focus, and the table view.
- **Links:** summary cards link to their modules.
- **Layout:** no horizontal scrolling at mobile, tablet or desktop widths; sidebar vs menu button at each width; every module page shows its title in the header on mobile.
- **Navigation:** every sidebar link checks that the header title **and** the page body rendered (in `auth.spec.ts`), plus all the protected-route and auth tests from Stage 2.

Optional screenshots: `E2E_SCREENSHOTS=<folder> npm run test:e2e`.

### Files created and modified (Stage 3)

**Created**
- `lib/dashboard/queries.ts`: all dashboard data (server-only, session-checked)
- `lib/business-context.ts`: currency, time zone and business name, with SRS defaults
- `lib/format.ts`: money ("Rs. 1,234.50"), quantities, dates and months (display only)
- `lib/time.ts`: business-calendar helpers (today and months in the business time zone; DATE column conversions)
- `lib/db/sql.ts`: schema-qualified table names for raw SQL
- `components/dashboard/kpi-cards.tsx`, `sections.tsx`, `monthly-chart.tsx`, `greeting.tsx`, `skeletons.tsx`
- `components/app-shell/page-title.tsx`: header page title (`<h1>`)
- `components/empty-state.tsx`, `components/status-badge.tsx`
- `components/ui/skeleton.tsx`, `components/ui/table.tsx` (shadcn)
- `tests/e2e/dashboard.spec.ts`, `tests/e2e/helpers.ts`, `tests/e2e/fixtures/dashboard-data.ts`

**Modified**
- `app/(app)/dashboard/page.tsx`: the dashboard (replaces the placeholder)
- `components/app-shell/header.tsx`: page title
- `components/module-placeholder.tsx`, `app/(app)/account/page.tsx`: the title moved to the header; empty-state styling
- `app/globals.css`: chart series and status colour tokens
- `tests/e2e/auth.spec.ts`: uses shared helpers; header-title checks; the password test restores the original password
- `scripts/e2e.ts`: seeds reference data into the test schema

No database schema changes and no migrations in Stage 3.

### Remaining unfinished functionality

- **All business modules are still placeholders:** Products, Suppliers, Shops, Purchases, GRN, Inventory, Deliveries, Invoices, Payments, Expenses, Reports, Settings. Until those modules record data, the dashboard on the real database shows zeros and empty states (by design).
- **Settings:** the business name, currency and time zone come from `business_settings`, which the Settings module will fill in. The dashboard uses the defaults (LKR, Asia/Colombo) until then.
- **Not on the dashboard yet** (Reports stage): a date-range filter, period comparisons, and PDF/Excel export.
- **Dark mode:** colour tokens for dark mode are defined (including chart colours), but there's no theme switch yet; the app follows light mode.
- The "View all" links and summary cards lead to module placeholders until those modules exist.

---

## Stage 2 summary

### Part 1: Database implementation

| Task | Result |
|---|---|
| Review schema against the SRS | All 21 SRS data entities (section 6) are present, plus the approved additions (purchase adjustments, shop snapshots, sessions, login attempts, numbering). **No missing fields, indexes or relationships were found, so no new migration was needed.** |
| Configure Neon | App: pooled `DATABASE_URL` through `@prisma/adapter-pg`, with a warm connection pool (see below). CLI: direct `DIRECT_URL` with `connect_timeout=30` added automatically in `prisma.config.ts`. |
| Run migrations | `prisma migrate deploy`: **"No pending migrations to apply."** The database was not reset and no data was deleted. |
| Generate Prisma Client | Prisma Client 7.10.1 generated to `lib/generated/prisma` (gitignored; regenerated on `npm install`). |
| Seed reference data | `npx prisma db seed`: added 4 units (Piece, Packet, Kilogram, Litre) and 8 numbering series (`PUR`, `GRN`, `B`, `INV`, `RCPT`, `SP`, `EXP`, `ADJ`; yearly reset, 6 digits). Insert-only and idempotent: existing rows are never changed. |
| Verify | `npm run db:check`: connection OK (PostgreSQL 18.7), 1 migration applied, 30/30 tables, reference data present. |

#### Migration details

| Migration | Applied | Contents |
|---|---|---|
| `20261223064551_init` | Stage 1, 2026-12-23 | 30 tables, 13 enums, 61 foreign keys, 82 indexes/uniques, 59 CHECK constraints, 3 append-only triggers |

Stage 2 added **no** migrations (schema unchanged).

### Part 2: Authentication

| Requirement | Implementation |
|---|---|
| Owner login (email + password) | Server Action `login` in `lib/auth/actions.ts`; form at `/login`. |
| Secure password hashing (FR-AUTH-03) | **Argon2id** (`@node-rs/argon2`), OWASP settings m=46 MiB, t=1, p=1. Parameters are stored in each hash so they can be raised later. |
| Secure sessions (FR-AUTH-06) | Database sessions: a random 256-bit token in an **httpOnly, Secure, SameSite=Lax** cookie named `__Host-erp_session` in production. Only the token's **SHA-256 hash** is stored (`sessions.token_hash`). 7-day lifetime; `last_used_at` refreshed at most every 5 minutes. |
| Logout (FR-AUTH-05) | Revokes the session in the database (`revoked_at`) and expires the cookie. Available from the header account menu and the sidebar. A replayed old cookie is rejected. |
| Password change (FR-AUTH-05) | `/account`: verifies the current password, enforces at least 12 characters, and **signs out all other devices**. |
| Protected routes (FR-AUTH-04) | Two layers. `proxy.ts` does an optimistic redirect to `/login?next=…` when there is no cookie. **`verifySession()`** (`lib/auth/dal.ts`) validates the session against the database on **every** protected page and Server Action. |
| Login rate limiting (FR-AUTH-04) | Database-backed (works on serverless): 5 failures per email or 20 per IP within 15 minutes trigger a temporary block. A successful login resets the per-email count. |
| No public registration (FR-AUTH-01/02) | No sign-up page. The owner account is created only with the CLI: `npm run owner:create` (hidden password prompt, refuses if an owner already exists). Recovery: `npm run owner:reset-password` (also signs out every device). |
| Form validation | Zod schemas (`lib/auth/validation.ts`), always enforced on the server; field-level messages. |
| Login error messages | One generic "Invalid email or password." for unknown email, wrong password or disabled account (no account enumeration). Timing is equalised with a dummy Argon2 check. |
| Credential handling | Open-redirect protection on `?next=`. Passwords never logged. The client bundle was scanned and contains no secrets or DB variable names. `server-only` guards all DB modules. |
| Audit (FR-AUD-01) | `audit_logs` rows for `auth.login`, `auth.logout`, `auth.password_change`, `auth.owner_create`, `auth.password_reset`. |
| Roles | None added: single owner only, per SRS 2.2. |

Also added: security headers (`X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`), removed the `X-Powered-By` header, and `/` now redirects to `/dashboard`.

### Part 3: Initial UI

| Item | Implementation |
|---|---|
| Login page | `/login`: card layout, show/hide password, pending state, field and form errors. Redirects to the dashboard if already signed in. |
| Protected layout | `app/(app)/layout.tsx`: static shell (prerendered); session-dependent parts stream in behind `<Suspense>` (required by Cache Components). |
| Sidebar navigation | 13 items (Dashboard, Products, Suppliers, Shops, Purchases, GRN, Inventory, Deliveries, Invoices, Payments, Expenses, Reports, Settings) with active-page highlighting. |
| Header | Owner name and initials, account menu (email, Change password, Log out). |
| Responsive | Fixed sidebar on desktop (≥1024 px); on mobile it collapses into a slide-out sheet. Safe-area insets respected for the Android APK. |
| Module pages | Placeholders only (no business logic); each lists the SRS features planned for that module and **performs the server-side session check**. |
| UI kit | shadcn/ui (Radix base, Nova preset), Tailwind CSS 4, lucide icons. Fonts: Geist plus **Noto Sans Sinhala**, so Sinhala text renders correctly in later stages. |

### Part 4: Test results

| Check | Command | Result |
|---|---|---|
| Database connection and migrations | `npm run db:check` | **Pass**: 5 checks OK (owner account shows WARN until you create it) |
| TypeScript | `npm run typecheck` | **Pass**: 0 errors |
| Lint | `npm run lint` | **Pass**: 0 problems |
| Production build | `npm run build` | **Pass**: 16 routes (15 partial prerender, 1 static) + proxy |
| End-to-end (Playwright, real PostgreSQL) | `npm run test:e2e` | **Pass: 30/30**, two consecutive full runs |
| Client bundle secret scan | (one-off script) | **Pass**: no secrets in `.next/static` |

The end-to-end suite runs against a **disposable `e2e_auth` schema** on Neon, with a throwaway owner whose password is randomly generated for each run. The schema is dropped afterwards, so the real `public` data is never touched (verified: 0 sessions, 0 audit rows, 0 users in `public` after the runs). Every test also fails if the browser logs a console or page error.

What the 30 tests cover:

- **Protected routes:** all 13 module pages plus `/account` redirect to login when signed out; `/` goes to login via `/dashboard`; a forged session cookie is rejected server-side.
- **Login validation:** required fields and email format.
- **Invalid credentials:** a wrong password and an unknown email both get the same generic message; the email field keeps its value.
- **Successful login:** the cookie is httpOnly, Secure, SameSite=Lax, Path=/ with a 43-character token; the account name and email show in the header.
- **Navigation:** the sidebar reaches all 13 placeholders and highlights the active item.
- **Redirects:** returns to the originally requested page (with its query string) after login; off-site `next` values are ignored.
- **Mobile layout (390 × 844):** the sidebar is hidden, the menu sheet opens, and it closes after navigating.
- **Logout:** works from the header and the sidebar; the cookie is removed, and replaying the old cookie is rejected.
- **Change password:** wrong current password, too-short new password, then success; afterwards the old password fails and the new one works.
- **Rate limiting:** an email is blocked after 5 failures ("Try again in 15 minutes").

#### Problems found and fixed during testing

| Problem | Fix |
|---|---|
| Logout didn't remove the `__Host-` cookie in the browser (the server-side revoke still worked). `cookies().delete(name)` sends the deletion without `Secure`, and browsers ignore `__Host-` cookies without it. | Expire the cookie with the same attributes it was set with (`lib/auth/session.ts`). |
| The login page had no heading (shadcn `CardTitle` renders a `div`). | Real `<h1>`. |
| Intermittent Prisma CLI error P1001 ("Can't reach database server"). | `connect_timeout=30` for the CLI (default 5 s). 0 failures in 18 runs afterwards. |
| Intermittent slow pages and logins (5 s+). Measured: about 1 in 7 new connections to Neon stalled for about 16 s on this machine. Traffic goes through a **TAP-Windows VPN adapter**. Queries on an open connection take about 80 ms. | Keep pooled connections warm for 5 minutes (pg's default is 10 s) and bound connection waits to 30 s (`lib/db/create-client.ts`). Test assertions allow 15 s. |

---

## Files changed in Stage 2

**Authentication core**
- `lib/auth/constants.ts`: cookie name/flags, lifetimes, rate limits, safe redirect check
- `lib/auth/password.ts`: Argon2id hash/verify, timing-equalising dummy check
- `lib/auth/validation.ts`: Zod schemas for login, new password and change password
- `lib/auth/session.ts`: create, read, revoke and prune sessions (token hashing)
- `lib/auth/dal.ts`: `verifySession`, `getOptionalSession`, `getCurrentUser`
- `lib/auth/rate-limit.ts`: database-backed login throttling
- `lib/auth/request-meta.ts`: client IP and user agent
- `lib/auth/actions.ts`: Server Actions `login`, `logout`, `changePassword`
- `lib/audit.ts`: audit log writer (transaction-aware)
- `proxy.ts`: optimistic route protection

**Database**
- `lib/db/create-client.ts` (new): shared Prisma client factory (pool tuning, optional test schema)
- `lib/prisma.ts`: now uses the factory (still `server-only`)
- `prisma.config.ts`: seed command; CLI connect timeout
- `prisma/seed.ts`: idempotent reference data
- `scripts/db-check.ts`: read-only health check
- `scripts/owner.ts`: owner create / reset password CLI
- `scripts/lib/env.ts`: loads `.env.local` for scripts

**UI**
- `app/layout.tsx`: metadata, viewport, Geist + Noto Sans Sinhala fonts
- `app/globals.css`: shadcn theme tokens; font stack
- `app/login/page.tsx`, `app/login/login-form.tsx`
- `app/(app)/layout.tsx`, `app/(app)/loading.tsx`
- `app/(app)/{dashboard,products,suppliers,shops,purchases,grn,inventory,deliveries,invoices,payments,expenses,reports,settings}/page.tsx`: placeholders
- `app/(app)/account/page.tsx`, `app/(app)/account/change-password-form.tsx`
- `components/app-shell/{brand,header,mobile-nav,nav-links,sidebar,user-menu}.tsx`
- `components/module-placeholder.tsx`
- `components/ui/{alert,avatar,button,card,dropdown-menu,input,label,separator,sheet}.tsx` (shadcn)
- `components.json`, `lib/utils.ts` (shadcn), `lib/navigation.ts`
- `app/page.tsx`: removed (create-next-app boilerplate)

**Config and tests**
- `next.config.ts`: `/` → `/dashboard` redirect, security headers, no `X-Powered-By`
- `package.json` / `package-lock.json`: dependencies (all pinned) and scripts
- `.gitignore`: Playwright artifacts
- `playwright.config.ts`, `tests/e2e/auth.spec.ts`, `scripts/e2e.ts`

**New dependencies (exact versions):** `@node-rs/argon2` 2.2.2, `zod` 4.6.7, `radix-ui` 1.8.4, `lucide-react` 1.89.0, `class-variance-authority` 0.7.1, `cn` 0.5.2 (shadcn's class merger), `shadcn` 4.24.1, `tw-animate-css` 1.4.0; dev: `tsx` 4.23.15, `@playwright/test` 1.65.2.

---

## Commands

| Purpose | Command |
|---|---|
| Create the owner account (once) | `npm run owner:create` |
| Reset the owner password | `npm run owner:reset-password` |
| Database health check (read-only) | `npm run db:check` |
| Apply pending migrations | `npm run db:migrate:deploy` |
| Seed reference data (safe to re-run) | `npm run db:seed` |
| Development server | `npm run dev` |
| Type check / lint / build | `npm run typecheck` · `npm run lint` · `npm run build` |
| End-to-end tests (uses installed Edge) | `npm run test:e2e` (`SKIP_BUILD=1` to reuse a build; `E2E_BROWSER_CHANNEL=chrome` for Chrome) |

---

## Remaining issues and notes (from Stage 2, still current)

1. **Owner account:** created (1 user exists in the real database).
2. **VPN slows database connections.** On this PC about 1 in 7 new connections to Neon stalled for about 16 s. The app now keeps connections warm, but deploy close to the Neon region (AWS ap-southeast-1, Singapore) and expect smoother behaviour without the VPN.
3. **pg SSL warning:** `pg` prints a notice that `sslmode=require` will change meaning in its next major version. Current behaviour is already the strict `verify-full`. To silence it, change `sslmode=require` to `sslmode=verify-full` in both URLs in `.env.local`.
4. **HTTPS required in production:** the session cookie is `Secure`. Over plain `http://` on a LAN IP (for example, testing the APK against `next start` on your PC), login won't persist. Use HTTPS, or `npm run dev` (which uses a non-Secure dev cookie).
5. **Per-IP rate limiting** relies on the host's `X-Forwarded-For` header. Confirm the chosen host sets it (Vercel, Render, Railway and Fly do).
6. **npm audit:** 4 high-severity advisories, all in the Prisma CLI's dev-time dependency chain (`effect`, `mysql2`); none in runtime code. The only fix offered is upgrading to Prisma 8, released 2026-12-22 and too new to adopt yet.
7. **Not in scope yet:** `business_settings` (business name and invoice details) is filled in by the Settings module; there is no email-based "forgot password" (the single-owner design recovers via `npm run owner:reset-password`); no idle-timeout sign-out (sessions last 7 days or until logout).
8. **E2E tests need network access to Neon** and an installed Edge or Chrome. They create and drop only the `e2e_auth` schema.
