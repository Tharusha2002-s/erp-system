# Technical Decisions

Decisions that shape the code, with the reason for each. Newest stage last. Business-rule decisions D1–D7 (approved with the schema) are in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md#8-decisions-needed-before-migration).

## Platform (Stages 1–2)

| # | Decision | Why |
|---|---|---|
| T1 | **Next.js 16 (App Router, Cache Components, Partial Prefetching)** as created; one app for browser and the Capacitor APK. | SRS 3: one hosted codebase. |
| T2 | **Prisma 7.10.1** pinned, not 8.x. | Prisma 8.0.1 was a day old at setup; financial data needs a settled release. |
| T3 | **`@prisma/adapter-pg`** on Neon's **pooled** URL for the app; **direct** URL for the CLI; CLI `connect_timeout=30`. | Prisma 7 requires a driver adapter. The CLI's default 5 s connect timeout caused intermittent P1001 errors. |
| T4 | Pool keeps idle connections **5 minutes** and caps connection waits at 30 s. | New TLS connections to Neon cost ~0.5–1 s (occasionally ~16 s through the owner's VPN); queries on open connections ~80 ms. |
| T5 | **Database sessions**: random 256-bit token in an httpOnly/Secure/SameSite=Lax `__Host-` cookie; only its SHA-256 hash stored; **Argon2id** passwords. | SRS FR-AUTH-03/06. Server-side revocation (logout, password change). |
| T6 | `verifySession()` (Data Access Layer) in **every** page, query and Server Action; `proxy.ts` only does an optimistic cookie check and lets Server Action POSTs through. | Layouts don't re-run on navigation. A proxy redirect breaks action responses. |
| T7 | Money **NUMERIC(14,2)**, buying unit cost **NUMERIC(14,4)**, quantity **NUMERIC(14,3)**; line totals rounded half-up per line; DB CHECKs verify the formulas. | SRS 3.2 decimal-safe money. Case prices split into units still add up. |
| T8 | **Append-only ledgers** (stock movements, cashbook, audit log) enforced by triggers; posted records are voided, never deleted. | SRS FR-AUD-02, 5.5. |

## UI and data access (Stages 3–4)

| # | Decision | Why |
|---|---|---|
| T9 | Session-dependent UI streams behind `<Suspense>`; no `use cache` on financial data. | Cache Components rules; figures must always be current. |
| T10 | Raw SQL uses `sqlTable()` for schema-qualified names. | The end-to-end tests run in a disposable `e2e_*` schema. |
| T11 | Forms submit via `onSubmit` + `useActionState` (not the `action` prop), are keyed by `router.bfcacheId`, and use `useId` field ids. | React resets `action` forms (losing input on validation errors). Cache Components keeps hidden pages mounted (React Activity), so ids would duplicate and create forms would reopen with stale values. |
| T12 | List state (search, filters, sort, page) lives in the **URL**; controls build on the last requested URL until navigation commits. | Shareable, back/forward-safe lists; avoids a race where a cleared search came back. |
| T13 | Cloudinary uploads only through Server Actions; content-sniffed JPEG/PNG/WebP ≤ 5 MB; **browser-side resize** of large photos; old assets deleted only after the DB commit. | SRS FR-PROD-10..13; phone photos are 3–8 MB. |
| T14 | End-to-end tests run against a **production build**, a **disposable Neon schema**, a random-password owner and a separate Cloudinary test folder, all cleaned up afterwards. | Real PostgreSQL behaviour without touching production data. |

## Purchases (Stage 5)

| # | Decision | Why |
|---|---|---|
| T15 | **Purchase lifecycle enum** `purchase_status`: DRAFT → ORDERED → PARTIALLY_RECEIVED → RECEIVED, plus CANCELLED. It replaces the generic POSTED/VOIDED on `purchases` only (an in-place conversion with explicit mapping; no data loss). | The owner asked for these statuses; the SRS defines purchases, payments and voids but no purchase statuses. Receipt states are separate business facts from "posted". |
| T16 | **Receipt states are derived, never set by hand**: `deriveReceiptStatus()` from `purchase_lines.received_quantity`, which the GRN module maintains. A DB CHECK keeps `0 ≤ received ≤ ordered`. | "Must not be marked fully received before all quantities are received" is guaranteed by construction. |
| T17 | **Drafts** have a reference but no batches, payments, payable or stock (`purchases_draft_has_no_money` CHECK). **Placing the order** creates one batch per line with **quantity 0** (`PENDING_RECEIPT`) plus the optional "amount paid now". | SRS FR-PUR-05/07 with decision D1: stock enters only through GRNs, so ordering never changes inventory. |
| T18 | An ORDERED purchase stays editable **until anything is received** (no GRN, no received quantity). Editing replaces its lines and their still-empty batches; the new total can't be below what's paid. After any receipt, only notes and the supplier reference can change. | Allows fixing mistakes before goods arrive without ever rewriting received stock. |
| T19 | **Cancel** (with reason) instead of delete. Cancelling an ORDERED purchase voids its empty batches and the payment made when ordering (supplier payment → VOIDED, cashbook **REVERSAL** entry). It is refused if a payment also covers other purchases, or if anything was received. | SRS 5.5: posted financial records are reversed, never deleted (decision D4 applied to purchases). |
| T20 | **No purchase discount field.** The buying price entered is the **net** cost per unit; the list shows subtotal = grand total. Later supplier credits go through `purchase_adjustments` (Payments stage). | The SRS has no purchase discount; batch cost must be the real net cost or inventory value and profit are wrong. Can be added as a line discount folded into unit cost if wanted. |
| T21 | One shared **BigInt fixed-point** module (`lib/fixed-decimal.ts`) computes line and grand totals in the browser and on the server. | Live totals always equal what's saved; no float errors (0.1 + 0.2). |
| T22 | **Document numbers** (`PUR-2026-000001`, `B-…`, `SP-…`) come from `INSERT … ON CONFLICT DO UPDATE … RETURNING` on a counter row inside the posting transaction, plus a UNIQUE index. | Concurrent saves can't collide (tested with two simultaneous saves). Rolled-back transactions don't consume numbers. |
| T23 | Purchase lines store **name, Sinhala name, code and unit snapshots** and their own prices; product edits never change them. | SRS 3.2 / FR-SALE-12. |
| T24 | Payment made when ordering is dated with the **purchase date**; cancellation reversals with the **cancellation day**. | Cashbook reflects when money actually moved. |
| T25 | TypeScript target raised to **ES2020** (type-checking only; Next compiles for the browser itself). | Needed for BigInt literals; BigInt is supported by every target browser and the Android WebView. |
| T26 | **Unit tests** (`npm run test:unit`, Node test runner via tsx) for pure logic: decimal arithmetic, purchase validation and workflow/receipt rules. | Fast, exact checks of rules the GRN module will rely on. |
| T27 | In development the Prisma client cached on `globalThis` is **tied to the generated `PrismaClient` class**; a regenerated client replaces it. | Otherwise a running dev server keeps validating against the pre-migration schema after `prisma generate`. |
