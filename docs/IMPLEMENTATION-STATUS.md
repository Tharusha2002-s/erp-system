# Implementation Status

**Last updated:** 2026-12-23
**Current stage:** Stage 2 (Database implementation and authentication): **complete**

| Stage | Scope | Status |
|---|---|---|
| 1 | Prisma + Neon setup, database schema design ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)) | Done |
| 2 | Database implementation, owner authentication, app shell UI | **Done** |
| 3+ | Business modules (products, suppliers, purchases, GRN, ...) | Not started |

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

## Remaining issues and notes

1. **Create your owner account:** run `npm run owner:create` in a terminal. Until then nobody can sign in (by design: no public registration).
2. **VPN slows database connections.** On this PC about 1 in 7 new connections to Neon stalled for about 16 s. The app now keeps connections warm, but deploy close to the Neon region (AWS ap-southeast-1, Singapore) and expect smoother behaviour without the VPN.
3. **pg SSL warning:** `pg` prints a notice that `sslmode=require` will change meaning in its next major version. Current behaviour is already the strict `verify-full`. To silence it, change `sslmode=require` to `sslmode=verify-full` in both URLs in `.env.local`.
4. **HTTPS required in production:** the session cookie is `Secure`. Over plain `http://` on a LAN IP (for example, testing the APK against `next start` on your PC), login won't persist. Use HTTPS, or `npm run dev` (which uses a non-Secure dev cookie).
5. **Per-IP rate limiting** relies on the host's `X-Forwarded-For` header. Confirm the chosen host sets it (Vercel, Render, Railway and Fly do).
6. **npm audit:** 4 high-severity advisories, all in the Prisma CLI's dev-time dependency chain (`effect`, `mysql2`); none in runtime code. The only fix offered is upgrading to Prisma 8, released 2026-12-22 and too new to adopt yet.
7. **Not in scope yet:** `business_settings` (business name and invoice details) is filled in by the Settings module; there is no email-based "forgot password" (the single-owner design recovers via `npm run owner:reset-password`); no idle-timeout sign-out (sessions last 7 days or until logout).
8. **E2E tests need network access to Neon** and an installed Edge or Chrome. They create and drop only the `e2e_auth` schema.
