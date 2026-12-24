# Stage 13A: deployment readiness report

**Date:** 2026-12-24 · **Branch:** `feature/deployment-readiness` · **Nothing has been deployed.** No database was created, changed or migrated; no account was connected; nothing was pushed.

## How the brief was adapted to this project

The Stage 13A brief is generic; where it didn't match the project, the project's actual design was kept:

| Brief assumed | This project | Decision |
|---|---|---|
| Production branch `main` | The repository's default branch is `master` (50 commits, all stages merged) | Keep `master` as the production branch; Vercel's production branch = `master`. Renaming would break existing links for no gain |
| An authentication secret variable | Sessions are random 256-bit tokens stored (hashed) in PostgreSQL; nothing is signed | No `AUTH_SECRET` needed |
| An application URL variable | The site builds no absolute URLs; Server Actions and redirects are same-origin | No `APP_URL` for the web; the Android build has `CAP_SERVER_URL` |
| Middleware | Next.js 16 renamed it: `proxy.ts` (optimistic login redirect; real checks in the data layer) | Verified as is |
| `next.config` images for Cloudinary | Product images use `unoptimized` with Cloudinary's own resizing | No `images` config needed; no Vercel image-optimisation quota used |
| `vercel.json` only if needed | Needed for one thing: the function **region** next to the database | Minimal `vercel.json` (`regions: ["sin1"]`) |
| Files in the repo root | Project docs live in `docs/` | New docs in `docs/`; `CLAUDE.md` and `.env.example` in the root |

## 1. Overall readiness

**Technically ready for a Vercel Hobby test / demo deployment**, once the accounts are connected and the manual steps in section 20 are done. The production build, lint, types and unit tests pass in a clean checkout with no secrets (exactly what CI and Vercel will run); every functional end-to-end test has passed on the final code (section 16; one test needed a re-run because of a slow connection); the live database is healthy (9 migrations, 32 tables) and untouched.

**Not yet suitable for the customer's commercial operations on Vercel Hobby:** Vercel's Hobby plan is for personal, non-commercial use. Running a business's daily sales and accounting on it would breach those terms. For real business use, choose a commercial plan (Vercel Pro) or another host before go-live. This stage prepares a **test / demo** deployment only; no plan was purchased or upgraded.

| | Count |
|---|---|
| Critical issues | 0 |
| High | 5 (3 fixed, 2 need your action / decision) |
| Medium | 9 (8 fixed, 1 needs the production address) |
| Low | 6 (2 fixed, 4 documented) |

## 2–5. Issues

### Critical
None. No secret in git history (all commits scanned for every `.env.local` value), no client access to the database, no wrong calculation found.

### High

| ID | Issue | Why it matters | Files | Status | How tested |
|---|---|---|---|---|---|
| D-H1 | Product photos up to 5 MB, Server Action body limit 6 MB, but **Vercel accepts at most 4.5 MB per request** | A 4.5–5 MB photo would fail with a platform error page instead of the app's message | `lib/cloudinary.ts`, `components/products/image-field.tsx`, `next.config.ts`, `tests/e2e/master-data.spec.ts` | **Fixed**: limit 4 MB (browser and server), body limit 4.5 MB. Phone photos are already resized in the browser (usually < 1 MB) | e2e: 4 MB + 1 byte refused with "Image must be 4 MB or smaller"; large camera photo resized under 4 MB |
| D-H2 | **Serverless database connections**: Vercel freezes function instances between requests; Neon closes connections that sit idle, so a resumed instance can reuse a dead connection ("Connection terminated unexpectedly", already seen in long test runs) | Random "Something went wrong" on login or saves | `lib/db/create-client.ts`, `package.json` (`@vercel/functions` 3.12.3, `@types/pg` 8.23.1) | **Fixed**: pool created explicitly; on Vercel `attachDatabasePool` closes idle connections before an instance is frozen and idle connections live 10 s; a dropped idle connection is logged instead of becoming an unhandled error. Long-running servers keep the 5-minute reuse | Type check, full e2e (local path). The Vercel-only path runs only on Vercel: verify after the first deployment (section 20) |
| D-H3 | **Region**: Neon is in AWS `ap-southeast-1` (Singapore); Vercel functions default to `iad1` (Washington) | Every query would cross the world (~200+ ms each); pages making several queries would take seconds | `vercel.json` | **Fixed**: `regions: ["sin1"]` (Singapore). Hobby allows choosing one region | JSON validated; effect measurable only after deployment |
| D-H4 | **One database for everything**: local development, the e2e tests (in a disposable schema) and the future production data all use the same Neon database today | Testing on your PC would write test records into the production database; a mistake could affect real records | `.env.local` (yours), Neon | **Needs your action**: create Neon branches `production` / `preview` / `dev` (free plan supports branches; see section 7). Not done here: creating databases needs your approval | n/a |
| D-H5 | **Vercel Hobby is non-commercial** | Hosting the customer's business on Hobby breaches Vercel's terms | n/a | **Needs your decision** (Pro plan or another host for production). Hobby is fine for your own testing / demo | n/a |

### Medium

| ID | Issue | Files | Status | How tested |
|---|---|---|---|---|
| D-M1 | No CI workflow | `.github/workflows/ci.yml` | **Fixed**: PRs into `master`, pushes to `master`, manual run; lockfile install, Prisma validate, ESLint, TypeScript, unit tests, production build; placeholders only, no deploy step (Vercel's GitHub integration deploys) | The exact steps run in a **clean clone without `.env.local`**: all pass. The workflow itself runs on GitHub after the first push |
| D-M2 | **Type check failed on a fresh checkout**: `PageProps` / `LayoutProps` are generated by Next.js and didn't exist yet (on this PC they were left over from earlier builds) | `package.json` (`typecheck`) | **Fixed**: `next typegen && tsc --noEmit` | Clean clone: fails before, passes after |
| D-M3 | Node.js version not declared (Vercel and CI would pick their own) | `package.json` `engines` | **Fixed**: `24.x` (matches this PC; Next.js 16 needs ≥ 20.9) | Clean-clone install and build on Node 24 |
| D-M4 | `.env.example` incomplete; no variable documentation | `.env.example`, `docs/DEPLOYMENT-ENVIRONMENT-VARIABLES.md` | **Fixed**: every variable the code reads, with purpose, visibility, environments, where to set, required or not | Cross-checked against all `process.env` references |
| D-M5 | Vercel gives Preview deployments the same variables as Production unless set per environment | Vercel settings | **Documented**: set Production and Preview values separately; Preview must never get the production `DATABASE_URL` | n/a |
| D-M6 | `@types/pg` older than the one Prisma's adapter uses (blocked passing our own pool) | `package.json` | **Fixed**: aligned to 8.23.1 | Type check |
| D-M8 | Found while testing D-H2: with a pool passed in, Prisma's `$disconnect()` no longer closed it, so command-line scripts (`owner:create`, `db:check`, seed) stayed alive afterwards (the test runner waited minutes at "Create throwaway owner") | `lib/db/create-client.ts` | **Fixed**: `disposeExternalPool: true` (disconnect closes the pool, as before) | `db:check` exits in 3 s; the e2e runner passes owner creation immediately |
| D-M9 | Prisma waits only **2 s** for a connection to start a transaction; Neon's free compute sleeps after a few idle minutes, and waking it plus a TLS handshake can take longer, so the first save after a quiet period could fail ("Unable to start a transaction in the given time", seen once in a test run) | `lib/db/create-client.ts` | **Fixed**: client default `maxWait` 15 s (per-call 30 s timeouts kept; Prisma merges the options field by field, checked in its runtime) | Full e2e run |
| D-M7 | Android release needs the production address | `capacitor.config.ts`, `scripts/android.ts` | **Ready, waiting for the address**: `CAP_SERVER_URL=https://… npm run android:release` (HTTPS root only, validated); no release built in this stage | Unit tests of the address rules |

### Low

| ID | Issue | Status |
|---|---|---|
| D-L1 | No `CLAUDE.md` | **Fixed**: created (rules, commands, where things are; imports `AGENTS.md`) |
| D-L2 | Brief expects `main`; repository uses `master` | Kept `master` (documented above) |
| D-L3 | Neon Free limits: small storage, monthly compute hours, compute sleeps after ~5 min idle (first request then waits ~0.5–1 s) | Documented; fine for testing; check the current limits on neon.tech before relying on them for production |
| D-L4 | Cloudinary Free limits (monthly credits for storage / transformations / bandwidth) | Documented; product photos are small and resized |
| D-L5 | The e2e suite isn't in CI (needs a real test database, Cloudinary test folder and a browser) | Documented; runs locally (`npm run test:e2e`). Can be added later with a dedicated Neon test branch as a GitHub secret |
| D-L6 | The local secret scanner flags the placeholder connection strings in `.env.example` / `ci.yml` | False positive (no real value matched); noted |

## 6. Next.js production audit

| Check | Result |
|---|---|
| All pages compile | Production build: 70 static pages generated, the rest dynamic; no errors |
| Server / client boundaries | `lib/prisma.ts` imports `server-only` (the build fails if a client component imports it); the 7 client components that reference server modules use `import type` only (erased) |
| Database access from the browser | None; no `NEXT_PUBLIC_` variables |
| Caching | No `"use cache"`, `revalidate` or `unstable_cache` anywhere: stock, balances and reports are read live per request; session reads sit inside `<Suspense>` (Cache Components) |
| Authentication in production | `NODE_ENV=production` switches to the `__Host-erp_session` cookie: Secure, HttpOnly, SameSite=Lax, path `/`, host-only; works on HTTPS (Vercel) |
| Route protection | `proxy.ts` redirects signed-out visitors; every page and Server Action verifies the session in the data layer (Stage 11 scan) |
| Production URL | Not needed by the web app (same-origin everywhere) |
| Error handling | Generic messages to users, details only in server logs (Vercel function logs) |

## 7. Neon and Prisma audit

| Check | Result |
|---|---|
| Connection strings | `DATABASE_URL` pooled (`-pooler`) for the app; `DIRECT_URL` direct for the Prisma CLI (`prisma.config.ts`); both `ap-southeast-1` |
| Prisma 7 configuration | `prisma.config.ts` (CLI, direct URL, 30 s connect timeout); runtime through `@prisma/adapter-pg` on the pooled URL; client generated on `postinstall` (Vercel and CI run it automatically; works without any database URL) |
| Serverless connections | One pool per function instance (max 10) through Neon's pooler; cleanup on Vercel (D-H2) |
| Migrations | 9 migrations, consistent with the schema (Stage 11: applied to a throwaway schema, empty diff); applied to the live database. **Not run in the Vercel build** (deliberate): migrations are applied from your PC with `npx prisma migrate deploy` |
| Money / quantities | NUMERIC everywhere; exact decimal arithmetic in code |
| Transactions and integrity | Stock, invoice, payment, adjustment and reversal changes are single transactions with row locks; DB constraints stop negative stock and over-allocation; unique request ids stop double submission; 19 integrity rules hold over all test data (Stage 11) |
| Environment separation | **D-H4**. Recommended Neon layout (free plan includes branching; check the current branch limit on neon.tech): `production` branch (real data; Vercel Production), `preview` branch (Vercel Preview; may be reset from production when needed), `dev` branch (your `.env.local` and the e2e tests). If branch limits get in the way: a second free Neon project for preview/dev |

**Never** run `prisma migrate reset` or `migrate dev` against the production branch; only `migrate deploy`.

## 8. Cloudinary audit

Server-side only configuration (`lib/cloudinary.ts`); upload accepts JPEG / PNG / WebP checked from the file bytes, max **4 MB** (D-H1), Cloudinary `allowed_formats`, unique names, no overwrite, 1600 px limit; PostgreSQL stores secure URL, public id, size, format; replacing or removing an image deletes the old one only after the database change; images are delivered by Cloudinary with on-the-fly resizing (`next/image` `unoptimized`), and load in the Android WebView (device test, Stage 12). Secrets never reach the browser or APK (APK scanned).

## 9. Authentication and security audit

Re-checked on top of the Stage 11 audit (see that report): Argon2id passwords; database sessions with 7-day expiry and revocation; login rate limit in PostgreSQL (per account and per proxy-reported IP, which Vercel sets correctly); parameterised SQL only; no raw HTML; CSV formula guard; Server Actions' origin check plus SameSite cookie against CSRF; upload content check; security headers (CSP frame-ancestors, HSTS, nosniff, no framing); generic error messages. Clients can't set buying or selling totals, stock, invoice totals, payment allocations, balances, batch costs or profit: all are computed on the server from the database (Stage 11 verified). No change weakens any of this.

## 10. Environment variables

See [DEPLOYMENT-ENVIRONMENT-VARIABLES.md](DEPLOYMENT-ENVIRONMENT-VARIABLES.md). Vercel needs **4 required** values per environment (`DATABASE_URL`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) plus the optional `CLOUDINARY_PRODUCTS_FOLDER` (recommended for Preview). `.env`, `.env.local`, `.env.production` are git-ignored; only `.env.example` (placeholders) is tracked; no secret found in any of the 50 commits.

## 11. GitHub repository

| Check | Result |
|---|---|
| Remote | `origin` = the public GitHub repository; default branch `master` |
| Working tree | Clean apart from this stage's changes (committed on `feature/deployment-readiness`, not pushed) |
| Lockfile | `package-lock.json`, installs cleanly with `npm ci` (clean clone) |
| Ignored | `.env*` (except example), `node_modules`, `.next`, generated Prisma client, test output, Android build output and signing keys |

Branch strategy (matches how the project has been built):
- `master`: production. Only merged after CI passes; Vercel deploys it to Production.
- `feature/*` / `fix/*`: work branches; Vercel builds each push as a Preview deployment (on the preview database).
- `develop`: not needed for a one-person project; add it only if several people work in parallel.

Recommended after connecting: in GitHub → Settings → Branches, protect `master` (require the CI check, no force-push).

## 12. CI pipeline

`.github/workflows/ci.yml`: Ubuntu, Node 24, `npm ci` (with Prisma generate), `prisma validate`, `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`; placeholders for the database and Cloudinary (never real credentials); read-only token; cancels superseded runs. **Simulated locally in a clean clone: all steps pass.** It will run on GitHub after the first push (not pushed in this stage).

## 13. Vercel compatibility

| Check | Result |
|---|---|
| Framework / commands | Next.js auto-detected; install `npm install` (lockfile), build `npm run build`, output `.next` (defaults, nothing to set); root directory = repository root |
| Node.js | 24.x from `package.json` engines |
| Prisma | Generated by `postinstall` during install; no database needed at build time (verified with placeholder URLs) |
| Region | `sin1` via `vercel.json` (D-H3) |
| Request bodies | ≤ 4.5 MB (D-H1) |
| Function duration | Report exports and the heaviest pages take seconds at most; the default limit is far above that |
| Filesystem | No runtime file writes (images go to Cloudinary; exports are generated in memory) |
| Background work | None (no cron, no long-running process) |
| Size | Standard Next.js output; Prisma client with the pg adapter (no native query engine binary) |
| Android helpers | `@capacitor/core` (small) detects the app; the plugins are loaded only inside the app (dynamic imports); in browsers nothing changes |

## 14. Android (Capacitor) readiness

Package `lk.retaildistribution.inventory`, app name "Retail Distribution", version 1.0.0 (code 1), Android 8.0+ / target 37. The app loads the **same hosted site** (no separate backend or database); the address is set at build time (`CAP_SERVER_URL`, HTTPS root only); release builds: HTTPS only, not debuggable, backups off, minimal permissions, signed with the key kept outside the repo (back it up). Cookies: the same Secure session cookie works in the WebView on the HTTPS address. **No release APK was built in this stage** (needs the production address).

## 15. Performance

Covered in depth in Stage 11 (all pages 0.7–1.8 s locally against Neon; lists paginated; report aggregation in SQL; no caching of business data). New here: the function region (D-H3) is the single biggest factor on Vercel; the idle-connection cleanup (D-H2) avoids failed requests after quiet periods. Neon free computes sleep after a few idle minutes; the first request afterwards waits for the database to wake (~0.5–1 s). Search indexes are not needed yet (measured: 96 ms at 200,000 invoices, Stage 11).

## 16. Build and test results

| Check | Result (final code) |
|---|---|
| `npx prisma validate` | Valid |
| `npm run lint` | Clean |
| `npm run typecheck` (`next typegen && tsc`) | Clean |
| `npm run test:unit` | **128/128** |
| `npm run build` | **Pass** (70 static pages) |
| CI steps in a **clean clone with no secrets** (`npm ci` from the lockfile, validate, lint, typecheck, unit, build, placeholder credentials) | **All pass** (this is what GitHub Actions and Vercel will run). Re-run after the last two database-client fixes only locally (they don't change installs) |
| `npm audit` | 0 vulnerabilities |
| Live database (read-only, before the outage below) | `db:check` OK (9 migrations, 32 tables, reference data, 1 owner); `db:integrity` 19/19 |

**End-to-end suite** (production build against a disposable test schema on Neon), four runs today, each one finding or confirming something:

| Run | Result | What it showed |
|---|---|---|
| 1 (after the pool change) | 144 passed, 1 failed | One delivery form stalled loading batches; it passes on its own (12/12 sales tests) |
| 2 | 131 passed, 2 failed, **7 h** | This PC went to sleep mid-run (`ERR_NETWORK_IO_SUSPENDED`); not a code problem. Also revealed **D-M8** (scripts not exiting), fixed |
| 3 (after D-M8) | 136 passed, 2 failed | **D-M9** ("unable to start a transaction in the given time"), fixed; and a dropped connection in the test's own database client (network) |
| 4 (after D-M9) | Interrupted | **This PC's internet stopped working** (HTTPS to github.com and neon.tech timed out; database logins timed out after 30 s), so the run could not finish |

**Follow-up (see [STAGE-13A-E2E-TEST-ANALYSIS.md](STAGE-13A-E2E-TEST-ANALYSIS.md)):** the e2e runner was made reliable (preflight, keep-awake, setup retry, pooled fixture connections, serial specs, HTML / JSON reports, environment-vs-application summary). On the final code **all 152 functional e2e tests passed** (137 in a full run + the 15 stock tests in a re-run after one network-caused timeout); 2 screenshot-only tests are skipped by design.

## 17. Fixed in this stage

D-H1 upload limit, D-H2 serverless database connections, D-H3 function region, D-M1 CI workflow, D-M2 fresh-checkout type check, D-M3 Node version, D-M4 environment variables, D-M6 pg types, D-M8 script shutdown, D-M9 transaction connection wait, D-L1 CLAUDE.md.

## 18. Unresolved

| Item | Needs |
|---|---|
| D-H4 separate production / preview / dev databases | Your approval to create Neon branches (or you create them) |
| D-H5 Vercel Hobby is non-commercial | Your decision on the production plan / host |
| D-M7 production Android APK | The production HTTPS address (after deployment) |
| One more full e2e run in a single go | A stable connection (optional confirmation; every test has already passed on the final code) |
| Vercel-only behaviour (pool cleanup, region latency) | A first deployment to verify |
| Physical phone, printer, and Play Store items | From Stage 12 |

## 19. Account connections still required

Connect these yourself (never paste passwords or keys into chat; enter them only in each service's own settings pages):

1. **GitHub**: already connected (`origin`). Push this branch when you approve.
2. **Vercel**: sign in with GitHub, "Add New Project", import the repository, production branch `master`. Vercel then builds every push automatically.
3. **Neon**: create the `production`, `preview` and `dev` branches in the Neon console (or approve me doing it with the Neon CLI on your PC), and copy their connection strings into Vercel / `.env.local` yourself.
4. **Cloudinary**: no change; copy the same three values into Vercel (optionally a separate folder for Preview).

## 20. Manual actions before deployment (in order)

1. Review this report; decide on the production plan (D-H5).
2. Neon: keep the current default branch (it already has all 9 migrations, reference data, the owner login and no business records) as **production**, and create `preview` and `dev` branches from it. Point your `.env.local` at `dev`.
3. On the production branch, from your PC (with that branch's `DATABASE_URL` and `DIRECT_URL` set in the terminal or a temporary env file): `npm run db:check`; only for a fresh, empty database: `npx prisma migrate deploy`, then `npx prisma db seed`, then `npm run owner:create` (with `OWNER_*` set just for that command). Never `migrate reset`.
4. Vercel: import the repository; set Production variables (production pooled `DATABASE_URL`, Cloudinary three values) and Preview variables (preview pooled `DATABASE_URL`, Cloudinary values, `CLOUDINARY_PRODUCTS_FOLDER=retail-distribution-preview/products`). Do not add `DIRECT_URL` or `OWNER_*`.
5. Merge `feature/deployment-readiness` into `master` and push (CI runs; Vercel deploys).
6. After the first deployment: sign in on the HTTPS address, check a few pages, watch Vercel's function logs for "[db]" messages, run `npm run db:integrity` against production from your PC.
7. Android: `CAP_SERVER_URL=https://<production address> npm run android:release`, install on your phone, test, keep the signing key backed up.
8. GitHub: protect `master` (require CI).
