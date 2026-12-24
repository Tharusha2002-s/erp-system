# Stage 13A: end-to-end test analysis

**Date:** 2026-12-24 · **Branch:** `feature/deployment-readiness` (not pushed) · Tests run only against the disposable `e2e_auth` schema; the live data was never touched.

## 1. Why earlier runs gave incomplete or unreliable output

| # | Problem | Root cause | Kind |
|---|---|---|---|
| 1 | A run took **7 hours** and ended with timeouts | The PC went to sleep mid-run (`net::ERR_NETWORK_IO_SUSPENDED`) | Environment |
| 2 | A run stalled at its very first step ("Resetting disposable schema") and, another time, at "Create throwaway owner" | (a) The runner's own database connections had **no connect timeout**, so a dead network hung forever. (b) After the Stage 13A pool change, `prisma.$disconnect()` no longer closed the pool, so CLI scripts (owner creation, seed, db:check) **never exited** | Test tooling (a) and an **application bug** (b), both fixed |
| 3 | A run was cut off with "Connection terminated due to connection timeout" everywhere | This PC's internet stopped working (HTTPS to github.com and neon.tech timed out) | Environment |
| 4 | Failures with "Connection terminated unexpectedly" inside tests | The test fixtures opened a **new TLS connection to Neon for every query** (`withTestDb`), with no timeout and no reuse; on a slow link each costs 5–12 s and some are dropped | Test tooling, fixed |
| 5 | "Unable to start a transaction in the given time" | Prisma waits only 2 s for a connection to start a transaction; a sleeping Neon free compute or a slow link takes longer | **Application**, fixed (15 s) |
| 6 | One failure produced a cascade of unrelated-looking errors ("duplicate key products_sku_key", "invalid input syntax for type uuid") | Three spec files (`purchases`, `receiving`, the dashboard fixture group) were not serial although their tests build on each other: after a failure Playwright restarts the worker, re-runs `beforeAll` (inserting the same fixtures again) and later tests read ids that were never set | Test design, fixed |
| 7 | Prisma P1017 "Server has closed the connection" during test-schema migrations | Network drop while setting up the disposable schema | Environment; the runner now retries setup once |
| 8 | Only console output; when it was cut off, results were lost | List reporter only; no saved results, no failure screenshots | Test tooling, fixed |
| 9 | Hard to tell network failures from real ones | Nothing measured the connection or classified failures | Test tooling, fixed |

Measured on this PC today: a new connection to Neon took from **0.7 s up to 12.5 s**, round trips 90–700 ms (normally ~50 ms), and for a while no HTTPS site was reachable at all.

## 2. Fixes

| File | Change |
|---|---|
| `scripts/e2e.ts` | **Preflight**: checks Neon (3 attempts) and Cloudinary before touching anything; if unreachable, stops with exit code 2 and says it is the environment. **Connect timeouts** (30 s) on its own connections. **Keeps Windows awake** during the run (standard execution-state request held by a child process that ends with the run; `E2E_ALLOW_SLEEP=1` to skip). **Setup retried once** from a clean schema (disposable, so safe). **End-of-run summary** from Playwright's JSON: passed / failed / flaky / skipped, each failure marked `[ENVIRONMENT]` (network-level error) or `[APPLICATION?]`, plus the database connect time before and after the run, with a warning when the link was slow |
| `playwright.config.ts` | Reporters: list (live), **HTML** (`playwright-report/`, `npx playwright show-report`), **JSON** (`test-results/e2e-results.json`, survives a cut-off console); **screenshots on failure** (traces were already kept) |
| `tests/e2e/fixtures/db.ts` | Fixtures share **one small pool** (reuse instead of a TLS handshake per query), pinned to the e2e schema at connect time (`search_path` option, verified on Neon), 30 s connect timeout, keep-alive; only the **connect** step is retried once (no SQL sent yet); query errors are never retried; a client that saw an error is discarded |
| `tests/e2e/fixtures/dashboard-data.ts` | Uses the same safe connection settings |
| `tests/e2e/purchases.spec.ts`, `receiving.spec.ts`, `dashboard.spec.ts` | `mode: "serial"` (as the other six specs already were): after a failure the dependent tests are reported as "did not run" instead of failing in misleading ways |
| `lib/db/create-client.ts` | (application) `disposeExternalPool: true` (scripts exit again), `transactionOptions.maxWait` 15 s, TCP keep-alive probes after 10 s so a dead connection is noticed instead of hanging a request |

Not changed on purpose: no test was skipped or disabled, no assertion was weakened, no retries were added to Playwright, and timeouts were not raised (the 15 s per-assertion limit stays).

## 3. Running the tests

```bash
npm run test:e2e                         # everything (≈ 25 min); summary at the end
npm run test:e2e -- tests/e2e/sales.spec.ts   # one file
npx playwright show-report               # browse the last run (screenshots, traces)
```

Files run in alphabetical order on one fresh schema, and some build on data from earlier files: **auth, dashboard, sales, reports, receipts** run on their own; **master-data** needs dashboard first; **purchases** and **receiving** use products and suppliers created by master-data (so run `dashboard master-data purchases` or `… receiving` together); **stock** and **settlements** create most of their own data but also run after the others in a full run; **zz-integrity** checks everything the others created, so it is only meaningful in a full run. Run the full suite before a release.

Keep the PC on a stable connection (the summary prints the connect time; above ~5 s, expect timeouts).

## 4. Workflow coverage (SRS)

| Workflow | Spec |
|---|---|
| Owner authentication, sessions, rate limit, redirects | `auth.spec.ts`, `zz-integrity.spec.ts` |
| Products (Sinhala names, Cloudinary photos), categories, suppliers, shops | `master-data.spec.ts` |
| Purchases (drafts, orders, partial payment, cancel, filters) | `purchases.spec.ts` |
| GRN, partial receiving, damaged / rejected, second GRN, void | `receiving.spec.ts` |
| Inventory, batches, adjustments, no negative stock, valuation | `stock.spec.ts` |
| Deliveries with manual batch choice, invoices (Sinhala, no internal figures), void | `sales.spec.ts` |
| Partial / full payments, outstanding, balance adjustments, supplier payments, expenses, cashbook | `settlements.spec.ts` |
| Sales / purchase / GRN / inventory / profit reports, exports | `reports.spec.ts`, `zz-integrity.spec.ts` |
| Receipts (58 / 80 mm, Bluetooth), business profile, Excel | `receipts.spec.ts` |
| Ledger integrity over all data, every page on a phone, Sinhala PDFs | `zz-integrity.spec.ts` |

## 5. Results

### End-to-end runs with the fixed runner (final code)

| Run | Network (database connect) | Passed | Failed | Skipped / did not run | Notes |
|---|---|---|---|---|---|
| A (before the serial-mode fix) | very slow (up to 12.5 s; round trips 90–700 ms) | 89 | 14 | 51 | 2 marked `[ENVIRONMENT]` (connection timeouts); the other 12 were requests exceeding 15 s on the slow link plus knock-on failures (duplicate fixture inserts, missing ids), which led to fix 6 |
| B | dropped mid-setup | 0 | 0 | all | Prisma P1017 while migrating the disposable schema; led to the setup retry |
| **C (full suite)** | 11.7 s before (warned), 2.0 s after | **137** | **1** | **16** | The one failure: a GRN confirmation still saving after 15 s (screenshot: button spinning, no server error) on 200–700 ms round trips; its 14 dependent stock tests then did not run; 2 skips are the screenshot-only "visual review" tests (run only with `E2E_SCREENSHOTS`) |
| **Stock re-run** (`tests/e2e/stock.spec.ts`) | 1.6 s before, 0.8 s after | **15** | **0** | 0 | Covers the failed test and the 14 that did not run |

**Result: every one of the 152 functional end-to-end tests has passed on the final code** (137 in run C + 15 in the stock re-run); 2 screenshot-only tests are skipped by design. No application error was logged in any of these runs. The only failure was a 15-second timeout caused by the slow connection; in production the app runs in Singapore next to the database (≈1–2 ms round trips), where the same GRN save takes well under a second.

One more run of the whole suite on a normal connection in one go is still recommended before release (run C took 45 min instead of the usual 25 because of the link).

### Other validation (final code)

| Command | Result |
|---|---|
| `npx prisma validate` | Valid |
| `npm run lint` | Clean |
| `npm run typecheck` | Clean |
| `npm run test:unit` | 128 / 128 passed, 0 failed, 0 skipped |
| `npm audit` | 0 vulnerabilities |
| `npm run build` | Pass (70 static pages) |

## 6. Remaining issues

| Item | Kind | What's needed |
|---|---|---|
| This PC's internet is unstable today (connections 0.7–12.5 s, round trips up to 700 ms, one full outage) | Environment | A stable connection for the final single full run |
| Confirming a GRN makes many sequential database round trips; fine next to the database (production), slow from a distant or poor link | Performance note, not a bug | Nothing for Vercel `sin1`; revisit only if the app is ever hosted far from the database |

## 7. Deployment readiness

Ready for a Vercel test / demo deployment, as set out in [STAGE-13A-DEPLOYMENT-READINESS-REPORT.md](STAGE-13A-DEPLOYMENT-READINESS-REPORT.md): all checks pass, every functional e2e test has passed on the final code, and the e2e command now reports results reliably (preflight, summary, HTML / JSON reports, screenshots, environment vs application classification). Nothing has been pushed or deployed.
