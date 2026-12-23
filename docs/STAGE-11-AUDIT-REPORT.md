# Stage 11 audit report: testing, security and performance

**Date:** 2026-12-24 · **Branch:** `feature/audit` · **Scope:** everything built in Stages 1–10 (and the receipt / Excel follow-up)

Status words used below: **Fixed** (changed in this stage and re-tested), **Verified** (checked by code inspection and an automated test that ran), **Not tested** (no automated or manual check), **Blocked** (could not be checked here), **Needs approval** (a change that needs the owner's decision first).

---

## 1. Summary

The application was audited module by module against the code, the database and the automated suites, without assuming earlier "done" markers were true. The core business rules hold: a new reconciliation check recomputes every cached stock quantity and money amount from the underlying records (stock movements, GRN lines, allocations, cashbook) over all the data the end-to-end suite creates through the UI, and **every record created by the application reconciles**.

| | Count |
|---|---|
| Findings | **14** (0 critical, 1 high, 4 medium, 9 low / informational) |
| Fixed | **10** (6 in the audit, 4 in the follow-up the owner asked for) |
| Decided, no code change | **3**, each with the business reasoning in section 16 (search index measured and not needed yet; strict script CSP; test fixtures) |
| Informational | **1** (no `CLAUDE.md`) |
| Database changes | **None** (no migration) |
| Secrets exposed | **None** (git history of all 37 commits scanned for every `.env.local` value: no hit) |

## 2. Modules audited and how

| Module | Evidence | Result |
|---|---|---|
| Authentication, sessions, access control | Code review of proxy, DAL, session, rate limit, password hashing; `auth.spec.ts` (30 tests); new open-redirect and header tests; scan of every server action and route for a session check | Verified, 1 high issue **fixed** (A11-01) |
| Master data (products with Sinhala names and Cloudinary images, categories, suppliers, shops) | `master-data.spec.ts` (search in English and Sinhala, duplicate SKU, required fields, image type/size, Cloudinary upload and replace); code review of `lib/cloudinary.ts` | Verified |
| Purchases | `purchases.spec.ts` (multi-line, totals, statuses, cancellation rules, purchase does not add stock); integrity checks P1–P3 | Verified |
| GRN | `receiving.spec.ts` (full, partial, multiple GRNs, accepted / damaged / rejected, duplicate submission, void, print with Sinhala); checks S2, S3, P4 | Verified |
| Inventory and batches | `stock.spec.ts` (batches, adjustments and reversal, no negative stock, low / out of stock, valuation); owner's example (20 @ Rs. 100 + 30 @ Rs. 120 = 50 units, Rs. 5,600, two batches) in `zz-integrity.spec.ts`; checks S1–S5 | Verified |
| Deliveries and invoices | `sales.spec.ts` (manual batch choice, one product from several batches, server-side totals, batch cost and profit, void returns stock to the same batch, customer invoice hides cost / profit, Sinhala PDF); checks S4, D1–D3 | Verified |
| Payments and finance (shop payments full / partial / several invoices, balance adjustments with reason, reversal once only, supplier payments, expenses, cashbook, receipts) | `settlements.spec.ts` (incl. concurrent payment + adjustment and double reversal); checks R1–R5, C1–C2 | Verified |
| Reports and analytics (43 reports, filters, exports) | `reports.spec.ts` (fixture vs hand-computed figures); report totals vs SQL over all suite data in `zz-integrity.spec.ts` | Verified |
| Receipts and printing (58 / 80 mm, Bluetooth, A4 invoice, GRN, statements) | `receipts.spec.ts`, `sales.spec.ts`; new Sinhala-font PDF checks for GRN and report print views | Verified (real printers: **Not tested**, see 13) |
| Every page on a phone | New sweep: all 66 routes (dynamic ones with real ids) at 390 px: HTTP status, browser errors, page heading, no horizontal overflow, load time | Verified |
| Database schema and migrations | `prisma validate`; all 9 migrations applied to a throwaway schema and diffed against `schema.prisma` (empty diff); guard triggers present; live `db:check` | Verified |

## 3. Findings

| ID | Severity | Module | Problem | Root cause | Fix / proposal | Files | Test | Status |
|---|---|---|---|---|---|---|---|---|
| A11-01 | **High** (security) | Login | A crafted link such as `/login?next=/%09/evil.example` sent the owner to another website right after signing in (phishing). | The redirect check only looked at the first characters; browsers delete tabs and line breaks from URLs, turning `/\t/evil` into `//evil` (another site). | Refuse control characters and backslashes, then require the path to resolve to the same origin. | `lib/auth/constants.ts` | Unit (8 cases) + e2e login with a crafted link | **Fixed** |
| A11-02 | Medium | Lists, forms, reports (8 modules) | Impossible dates such as `2026-02-30` passed date checks; depending on the page they were silently rolled into March (wrong period) or rejected by PostgreSQL with an error page. | Format-only regex checks; `Date.parse` rolls invalid days over. | One shared `isCalendarDay()` (round-trip check) used by every date filter and form. | `lib/time.ts`, `lib/{deliveries,finance,grn,inventory,purchases}/{queries,validation}.ts`, `lib/reports/period.ts` | Unit tests | **Fixed** |
| A11-03 | Medium (security) | All pages | No Content-Security-Policy or HSTS header. | Not configured. | Added `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'` and `Strict-Transport-Security`. Script sources are not restricted (see A11-10). | `next.config.ts` | e2e header test | **Fixed** |
| A11-04 | Medium (integrity tooling) | Finance, stock | No way to prove that cached balances (batch remaining, invoice paid / reduced, purchase paid, cashbook) still match their records. | Not built in earlier stages. | `lib/integrity/checks.ts` (19 rules), `npm run db:integrity` (read-only transaction, safe on production) and an e2e run over all suite data. | `lib/integrity/checks.ts`, `scripts/integrity.ts`, `package.json`, `tests/e2e/zz-integrity.spec.ts` | Ran on the live DB (19/19) and on all e2e data | **Fixed** |
| A11-05 | Low | Balance adjustments | A tampered "balance seen" field made the save fail with a generic error and an error log instead of the normal "balance changed" message. | The value was parsed as a decimal without a format check. | Treat a malformed value as "balance changed". Nothing was ever saved wrongly. | `lib/finance/shop-actions.ts` | Code review | **Fixed** |
| A11-06 | Low | Reports (Stage 10) | Same impossible-date issue in the new period parser. | As A11-02. | Fixed in Stage 10, now uses the shared check. | `lib/reports/period.ts` | Unit | **Fixed** |
| A11-07 | Medium (performance, future) | Search | Searches use `ILIKE '%text%'` (product names in English / Sinhala, shops, invoice numbers), a full scan per search. Fine at a single distributor's volume today. | No trigram index. | Add `pg_trgm` GIN indexes on the searched columns when invoices reach tens of thousands. Needs a migration and a PostgreSQL extension. | migration | — | **Decided** (measured, see 16) |
| A11-08 | Low (security) | Dependencies | `npm audit`: 4 "high" advisories, all inside the Prisma **CLI** tooling (`effect` ReDoS, `mysql2` SQL injection in MySQL mode). Not loaded by the running app; we use PostgreSQL. | Upstream. | Update Prisma when a release drops them. No runtime exposure. | `package.json` | `npm audit` | **Fixed** (follow-up) |
| A11-09 | Low (security) | Login rate limit | The per-IP limit uses the first `X-Forwarded-For` value. On hosts that append to (rather than overwrite) that header, an attacker could vary it. The per-account limit (5 failures) is unaffected. | Host-dependent header trust. | Confirm on the production host (Vercel overwrites the header); otherwise read the host's trusted client-IP header. | `lib/auth/request-meta.ts` | — | **Fixed** (follow-up) |
| A11-10 | Low (security) | All pages | CSP does not restrict script sources. | A strict `script-src` needs a per-request nonce, which makes every cached page dynamic (slower, more database load). React escapes all output and no page uses raw HTML, so the XSS surface is small. | Keep; revisit if third-party scripts are ever added. | — | — | **Kept** (business decision, see 16) |
| A11-11 | Low (test quality) | e2e fixtures | Several specs insert ready-made records directly with SQL (e.g. `INV-PAY-…`, `B-RPT-…`) without the stock movements / GRN / cashbook rows the app writes, so those fixture rows don't satisfy the ledger rules. | Shortcuts to set up scenarios quickly. | The integrity test checks every **app-created** row strictly and lists fixture rows separately. Making the fixtures ledger-complete would change other specs' expectations; do it when those specs are next touched. | `tests/e2e/*.spec.ts` | `zz-integrity.spec.ts` | **Kept** (business decision, see 16) |
| A11-12 | Low (UX / Android) | All pages | Many buttons and inputs are 36 px high; Android recommends 48 dp touch targets. | Desktop-first sizing (shadcn defaults). | Increase control height on touch devices in Stage 12. | `components/ui/*` | — | **Fixed** (follow-up) |
| A11-13 | Low | Audit log | Viewing and exporting reports is not recorded in the audit log. | Read-only actions were not audited. | Add an `report.export` audit entry if wanted. | `app/api/export/report/route.ts` | — | **Fixed** (follow-up) |
| A11-14 | Info | Process | The brief asks to read `CLAUDE.md`; the repository has `AGENTS.md` (Next.js agent instructions) and no `CLAUDE.md`. | — | None needed; noted. | — | — | Noted |

No **critical** finding: no data loss, no wrong financial calculation, no broken core workflow and no exposed secret was found.

## 4. Financial and inventory integrity

The 19 rules in `lib/integrity/checks.ts` (each a read-only query listing rows that break it):

| Area | Rules |
|---|---|
| Stock | S1 batch remaining = Σ its stock movements · S2 batch received = Σ **accepted** quantity of confirmed GRN lines (damaged / rejected never stock) · S3 GRN movements match accepted quantity, voided GRNs reversed, drafts move nothing · S4 each delivery line takes its quantity from **its own** batch and a void returns it to that batch · S5 movements and lines belong to the batch's product |
| Sales | D1 invoice total, COGS and shop margin = Σ lines · D2 each line's cost snapshot = its batch's exact buying price (never averaged) · D3 voided invoices carry no payments or reductions |
| Receivables | R1 invoice paid = Σ allocations of posted payments · R2 invoice reduced = Σ applications of reductions still in force · R3 the same for balance increases · R4 posted payments fully allocated · R5 reductions in force fully applied |
| Purchases | P1 purchase total = Σ lines · P2 paid = posted supplier allocations, credited = posted supplier credits · P3 supplier payments fully allocated · P4 line received = Σ confirmed GRN deliveries |
| Cash | C1 every shop payment, supplier payment and expense has exactly one cashbook entry of the same amount; voided ones are reversed exactly once · C2 a reversal moves the same amount the other way |

Results: **live database** 19/19 (it currently holds no business records, so this proves the queries, not the data); **all e2e data: 0 application rows break any rule** (section 11).

Report reconciliation over all e2e data (report total vs SQL over the records): sales, gross profit, purchases, stock valuation, shop outstanding, supplier outstanding, cashbook money in and out: **all equal**.

Accounting separation verified in code and tests: invoices record sales (not cash); shop payments record cash and settle invoices; purchases record obligations (not payments); supplier payments settle purchases; balance adjustments change what a shop owes and never touch the cashbook; expenses are separate; collections are never revenue; supplier payments are never purchases; profit uses batch cost snapshots; voided and reversed records drop out of active totals (they are new records, never edits).

## 5. Database and Prisma

| Check | Result |
|---|---|
| `prisma validate` | Valid |
| Migrations vs schema | All 9 applied to a throwaway schema; diff against `schema.prisma` is empty; guard triggers present |
| Live database | 9 migrations, 32 tables, reference data and 1 owner (`npm run db:check`); not modified by this stage |
| Money and quantity types | `NUMERIC(14,2)` money, `(14,4)` unit cost, `(14,3)` quantity; no float columns; TypeScript uses `Prisma.Decimal` or exact BigInt sums |
| Constraints | CHECKs for amounts, payment status, void fields, line totals and costs, stock not negative, receipt ranges; UNIQUE request ids (no double submission) and one reversal per record; append-only triggers on movements, cashbook, delivery lines, adjustment applications |
| Transactions and races | Stock, invoice, payment, adjustment and reversal changes run in one transaction with row locks in a fixed order (shop → invoices → batches; supplier → purchases); concurrency tested in `settlements.spec.ts` and `sales.spec.ts` |
| Deletion | Business records are never deleted (Restrict foreign keys, guard triggers); only drafts can be discarded, and a product, supplier or shop can be deleted only while no transaction uses it (otherwise it is deactivated) |

## 6. Server-side security

| Area | Result |
|---|---|
| Authentication on every server action and API route | Verified by a scan of all `"use server"` modules and route handlers: each export checks the session (`verifySession`) or is the login itself; helpers without a check are only reachable from checked code |
| Pages | The proxy sends signed-out visitors to login; every page reads data through the session-checked data layer; tested for every module |
| Sessions | 256-bit random token in an httpOnly, SameSite=Lax cookie (`__Host-`, Secure in production); only its SHA-256 hash stored; 7-day expiry; revocation and inactive owner checked on every request |
| Passwords | Argon2id (46 MiB, OWASP parameters); never logged |
| Rate limiting | Login: 5 failures per account and 20 per IP address in 15 minutes, stored in PostgreSQL (works on serverless hosts); see A11-09 |
| Input validation | Every form validated on the server (zod / explicit checks); ids must be UUIDs; dates real days (A11-02); amounts and quantities parsed exactly |
| Trusted values | Invoice totals, costs, profit, balances, stock and payment totals are always recomputed on the server from the database; the browser supplies only quantities, selling prices, chosen batches and amounts to pay |
| SQL injection | All raw SQL uses tagged templates (parameters); the only spliced identifiers are table / schema names checked against `^[a-z_][a-z0-9_]*$` |
| XSS | No `dangerouslySetInnerHTML` or `innerHTML`; React escapes output; CSV export guards against formula injection |
| CSRF | Server Actions check the Origin header (Next.js); SameSite=Lax cookie; the export route is GET and read-only |
| Errors | Users see generic messages; details only in server logs (no secrets in messages) |
| Customer documents | Shop invoice, thermal receipt, payment receipt, adjustment note and statement are built from shop-facing fields only (tested: no cost, batch or profit text) |

## 7. Secrets and environment

| Check | Result |
|---|---|
| `.env*` ignored by git (except `.env.example` with placeholders) | Verified |
| Secrets in git history | All 37 commits (all branches) scanned for every value in `.env.local`: **no hit** |
| Secrets in client code | No `NEXT_PUBLIC_` variables; database and Cloudinary credentials read only in server-only modules |
| Logs | Errors are logged without credentials; connection strings never printed |
| Production vs development | Cookie name / Secure flag switch on `NODE_ENV`; e2e uses a disposable schema; production values are set on the host |

No rotation is needed.

## 8. Cloudinary

Server-side only configuration; upload checks size (≤ 5 MB) and the **actual** file format from its bytes (JPEG / PNG / WebP), Cloudinary `allowed_formats`, unique file names, no overwrite, 1600 px limit; URL and public id stored on the product; an old image is deleted only when the owner replaces or removes it, or deletes a product that no transaction uses (no invoice or other document stores product images); upload failures shown to the owner; missing images fall back to a placeholder. Tests upload to a separate test folder and clean it up (0 test assets left).

## 9. Frontend, Sinhala and printing

- All 66 routes open on a phone (390 px) with no horizontal overflow, a page heading and no browser errors (new sweep); wide tables scroll inside their own box.
- Sinhala: product names on invoices, receipts, GRNs and reports; Noto Sans Sinhala is loaded by the pages and **embedded in the PDFs** (verified for the A4 invoice, the 80 mm receipt, the GRN document and report print views).
- Customer-facing documents carry no buying price, batch cost, COGS or profit (tested).

## 10. Performance

- Page load times for every route (production build, phone viewport, Neon over the internet): median 0.8 s, slowest 1.8 s (section 11). No page needed optimising.
- Lists and reports are paginated or capped on the server (lists 20 rows per page; report viewer 50 rows per page, at most 5,000 rows per report); aggregation is done in PostgreSQL.
- Write paths loop per document line inside one transaction (bounded by the lines of one document, kept for the fixed lock order) — not an N+1 read problem.
- No caching is applied to balances, stock or financial figures (always read live).
- Proposed (A11-07): trigram indexes for substring search when data grows.

## 11. Test results

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **Pass** (0 errors) |
| ESLint | `npx eslint .` | **Pass** (0 errors, 0 warnings) |
| Prisma schema | `npx prisma validate` | **Valid** |
| Migrations | 9 migrations applied to a throwaway schema, diffed against the schema | **Empty diff**, schema dropped afterwards |
| Live database health | `npm run db:check` (read-only) | **OK**: 9 migrations, 32 tables, reference data, 1 owner |
| Live database integrity | `npm run db:integrity` (read-only transaction) | **19/19 OK** (no business records yet) |
| Unit tests | `npm run test:unit` | **Pass: 122/122** (6 new: redirect sanitizer, calendar days, integrity-check safety) |
| End-to-end | `npm run test:e2e` (production build, disposable `e2e_` schema on Neon, Edge) | **Pass: 153/153** in 23.2 min (6 new in `zz-integrity.spec.ts`) |
| Secret scans | working tree + all 37 commits | **0 hits** |
| Dependency audit | `npm audit` | 4 high in Prisma CLI tooling only (A11-08); **0 after the follow-up** |

**Integrity over all e2e data** (the suite buys, receives, delivers, voids, pays, adjusts and reverses through the UI before this runs): **0 rows created by the application break any of the 19 rules.** 34 rows break S1–S4 / P1–P2 / P4, all of them records that other specs insert directly with SQL as fixtures (`INV-PAY-…`, `B-RCP-…`, `PUR-TEST-…`, `GRN-RPT-…`; finding A11-11), not app data.

**Reports vs records over all e2e data:** sales, gross profit, purchases, stock valuation, shop outstanding, supplier outstanding, cashbook money in and out: **all equal** the SQL totals.

**Owner's batch example:** Product A, batch 001 = 20 @ Rs. 100 and batch 002 = 30 @ Rs. 120: **50 units, Rs. 5,600.00, listed as two batches** (Rs. 2,000.00 and Rs. 3,600.00).

**Every page on a phone:** 66 routes (all list, detail, form, document and report pages, with real record ids) at 390 px: no HTTP error, no browser error, a page heading, no horizontal overflow. Load times (production build, Neon over the internet): median **0.8 s**, slowest 1.8 s (dashboard, first page after login), then payments received 1.4 s, purchase edit 1.2 s, batch detail 1.2 s, cashbook 1.2 s.

**Sinhala PDFs:** the Noto Sans Sinhala font is embedded in the PDF of the A4 invoice, the 80 mm receipt, the GRN document and the report print view.

**Security tests:** headers present (`X-Frame-Options`, `nosniff`, CSP `frame-ancestors 'none'`, HSTS, no `X-Powered-By`); a crafted `next=/%09/evil.example` login link lands on the dashboard; every page and the export API redirect to login without a session.

A first run of the new spec stopped on the fixture rows (A11-11) before they were separated from app rows; one earlier e2e start stalled while connecting to Neon and passed when rerun (network, not the app).

## 12. Build results

The production build (`next build`, Next.js 16.5.3 with Turbopack) **succeeds** as part of every e2e run: compiled successfully, 70 static pages generated, server started and served all 153 tests.

## 13. Remaining issues and limits

- All findings are fixed or decided (section 16). Kept by decision: A11-07 (until ~200,000 invoices), A11-10, A11-11.
- **Not tested:** physical 58 / 80 mm printers (Bluetooth printing is tested against a simulated BLE printer), real phones (tested in a phone-sized browser), a production host (headers / HTTPS / IP header depend on it), very large data volumes.

## 14. Android readiness (for Stage 12, not started)

The app is server-rendered (Server Actions, live database), so the Android app must be a **Capacitor shell that loads the hosted HTTPS site** (`server.url`); a static export is not possible and the app needs internet. Sessions persist in the WebView's cookie store (7 days).

| Feature | In a browser today | In an Android WebView | Stage 12 change |
|---|---|---|---|
| Print / Save as PDF (`window.print()`: invoices, receipts, GRN, statements, reports) | Works | `window.print()` does nothing | Native print bridge (Android PrintManager) or a Capacitor print plugin |
| Bluetooth receipt printing (Web Bluetooth) | Chrome / Edge | Not available | Capacitor BLE plugin (e.g. `@capacitor-community/bluetooth-le`) reusing the existing ESC/POS raster encoder (`lib/printing/escpos.ts`) |
| Share receipt image (`navigator.share`) | Android Chrome | Not available | `@capacitor/share` + `@capacitor/filesystem` |
| CSV / Excel download (`<a download>`) | Works | Ignored unless handled | Download handler or Filesystem + Share |
| Product photo upload (`<input type=file>`) | Works | Works via Capacitor's file chooser (camera or gallery) | Camera permission in the manifest |
| Session cookie (`__Host-`, Secure) | Works | Works on the HTTPS origin | Load the HTTPS URL only |
| Touch targets | 44 px on touch screens (A11-12, fixed) | Same | None |
| Back button, status bar, safe areas | n/a | Needs handling | `@capacitor/app` back handling, viewport-fit |

No other desktop-only interaction blocks Capacitor (no hover-only actions; dialogs and menus work by touch; layouts tested at phone width).

## 15. Recommended next actions

1. Choose the production host (HTTPS) before Stage 12; the Android shell loads that URL.
3. Run `npm run db:integrity` after go-live, e.g. monthly or after any manual database work.
4. Stage 12: implement the Android changes in section 14.

## 16. Follow-up: remaining items resolved (owner's request "fix the remaining with the best solution for the business")

Each remaining item was weighed against how the business runs day to day: one owner, deliveries and collections done on a phone at the shop, a few hundred products and shops, invoices growing every day, everything on one Neon database.

| ID | What was done | Business reasoning |
|---|---|---|
| A11-07 search speed | **Measured, no index now.** On a throwaway schema with 200,000 invoice-like rows (about five years at 100 invoices a day) the app's search (`ILIKE '%…%'` on invoice number and shop name, newest 20) takes a median **96 ms** on the database. Today, with a few thousand rows, it is 1–2 ms. Products and shops (hundreds of rows) are too small for an index to be used at all. | A trigram index needs the `pg_trgm` extension installed on the production database and a migration, for a gain nobody would notice for years. **Revisit when invoices pass ~200,000 or a search takes more than about 0.3 s**; the fix then is a GIN `gin_trgm_ops` index on `deliveries.invoice_number` and `shop_name_snapshot`. The extension was not installed, not even temporarily. |
| A11-08 tooling advisories | **Fixed.** npm `overrides` lift `effect` to 3.22.6 and `mysql2` to 3.25.0 (the first fixed releases in the same major versions, both over two weeks old) inside the Prisma CLI. `npm audit`: **0 vulnerabilities**. Prisma validate / generate, all migrations on a throwaway schema (empty diff) and the full suite pass. | Removes the warnings without waiting for a Prisma release; remove the overrides when Prisma ships the fixes. |
| A11-09 login limit IP | **Fixed.** The per-IP limit now uses the **last** `X-Forwarded-For` entry (added by the nearest proxy, which a client can't forge), then `X-Real-IP`. Same result on Vercel (single entry); correct on hosts that append. | Works on any host the owner picks, so the hosting decision doesn't depend on it. The per-account limit was already safe. |
| A11-12 touch targets | **Fixed.** On touch screens (`pointer: coarse`) buttons, inputs, selects and menu items are at least **44 px** high (icon buttons 44 × 44); desktop layouts unchanged. Tested on an emulated touch phone: every route still fits the screen, every control on the new-delivery form is ≥ 44 px. | Deliveries and payments are entered on a phone at the shop; a mis-tap can pick the wrong batch or amount. Done now rather than waiting for the Android app, because the phone browser is used today. |
| A11-13 export audit | **Fixed.** Every successful export (CSV or Excel, any report) writes a `report.export` audit entry: owner, time, IP, report, period and filters, file name and size — never the figures. Report *views* are not logged. | Exports take buying costs, profit and every shop's balance out of the system as files; if the account were ever misused, this shows what left and when. Logging every page view would bury the log in noise. |
| A11-10 strict script CSP | **Kept.** | A nonce-based policy makes every page render per request: slower pages on mobile data and more database load (cost), to block a kind of attack the app already resists (React escaping, no raw HTML, no third-party scripts). Revisit only if third-party scripts are ever added. |
| A11-11 e2e fixtures | **Kept.** | They are test shortcuts, not business data; the integrity test already checks every app-created record strictly (0 failures). Rewriting other specs' fixtures risks breaking verified tests for no effect on the business. |

Follow-up test results: `tsc` and ESLint clean; unit **124/124**; e2e **154/154** (25.7 min; every route on an emulated touch phone, median 0.7 s, slowest 1.7 s); integrity over all e2e data: **0 application rows** break any rule; production build passes; `npm audit` 0 vulnerabilities; no database change.

