# Security and performance audit (December 2026)

This is a review of the ERP against the owner's two checklists, "Performance.pdf" and "Security.pdf". Both are generic enterprise lists written for multi-user, high-traffic sites on Next.js 14. This app is different:

- one owner;
- Next.js 16 with Cache Components;
- Vercel and Neon.

So each item was checked against the actual code. Items marked "not applicable" are left out on purpose; the reasons are given.

## 1. Security (OWASP Top 10)

| Area | Status | Where |
|---|---|---|
| Password hashing | **In place**: Argon2id (stronger than the bcrypt the PDF suggests). Minimum 12 characters, with a dummy hash for unknown emails so timing reveals nothing. | `lib/auth/password.ts`, `validation.ts` |
| Sessions | **In place**: random token in an httpOnly, Secure, SameSite=Lax cookie; the database stores only its SHA-256 hash. 7-day expiry. Logging out or changing the password revokes the session(s). | `lib/auth/session.ts`, `dal.ts`, `actions.ts` |
| Authorization | **In place**: every page, Server Action and route checks the session on the server (`verifySession`). `proxy.ts` is only a fast redirect. | `lib/auth/dal.ts` |
| Brute force / rate limiting | **In place**: login throttling per email and per IP, stored in the database (works on serverless). | `lib/auth/rate-limit.ts` |
| CSRF | **In place**: Next.js checks the Origin header against the host on every Server Action. The cookie is SameSite=Lax. The only route handler (`/api/export/report`) is a read-only GET. | — |
| SQL injection | **In place**: Prisma (parameterised) and tagged `$queryRaw` only; no `$queryRawUnsafe` in app code. | — |
| XSS | **In place**: React escapes all output. The one `dangerouslySetInnerHTML` is the fixed theme script (no user data). There's no user-supplied HTML. | `app/layout.tsx` |
| Security headers | **In place**: HSTS, X-Frame-Options DENY, nosniff, Referrer-Policy, and a CSP with `frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`. No X-Powered-By. **Tightened now**: Permissions-Policy switches off microphone, location, payments, USB, serial, HID, Bluetooth and ad-topics. | `next.config.ts` |
| File uploads | **In place**: checked by file signature (JPEG/PNG/WebP), 4 MB limit, stored in Cloudinary (never on the server), server-side only. | `lib/cloudinary.ts` |
| Sensitive data | **In place**: secrets only in environment variables, never committed. Customer documents are built from a separate query that never reads costs. | `lib/deliveries/queries.ts` |
| Error handling | **Added now**: error pages that never show messages or stacks (only a reference code). The app shell stays usable, and there's a last-resort page and a plain not-found page. | `app/(app)/error.tsx`, `app/global-error.tsx`, `app/not-found.tsx` |
| Logging / audit trail | **In place**: an append-only `audit_logs` table (the database refuses edits) records every change, export, sign-in, sign-out and password change; failed sign-ins are kept in `login_attempts` (used by the throttle). | `lib/audit.ts` |
| Vulnerable dependencies | **Added now**: `npm audit` in CI fails on high or critical vulnerabilities in production packages. Dependabot proposes updates weekly (security updates immediately). Audit today: **0 vulnerabilities**. | `.github/workflows/ci.yml`, `.github/dependabot.yml` |
| HTTPS / TLS | **In place**: Vercel serves only HTTPS with TLS 1.3, plus HSTS. The Android app refuses plain HTTP in release builds. | — |

**Not applicable, deliberately not done:**

- NextAuth, OAuth and social login: the existing login meets all the session requirements, and there's no third-party sign-in.
- Roles (RBAC/ABAC) and tenant isolation: there's one owner and no tenants.
- CSRF token middleware: Server Actions already verify the origin.
- Upstash, Redis and winston: they need paid or extra services; the database-backed limiter and audit log do the job on serverless.
- XML/XXE: the app parses no XML.
- SSRF: the server never fetches user-supplied addresses.
- Encrypting columns: Neon encrypts the database at rest, and no third-party secrets are stored in it.
- `X-XSS-Protection`: deprecated, and it can create problems; modern browsers ignore it.

**Not done yet (owner's decision):**

- A strict script Content-Security-Policy.
- Two-factor sign-in (TOTP). This is the biggest remaining gain; it needs a migration.

## 2. Performance

| Area | Status |
|---|---|
| Rendering | Every page is Partial Prerender: a static shell sent at once, with database sections streamed in behind `<Suspense>` with skeletons (Cache Components). Client components are used only where there's interaction (59 files). |
| Bundles | Production build: the largest browser files are React (72 KB gzip), the Next.js router and Radix UI (31 + 15 KB). No moment, lodash or chart libraries; charts are plain SVG. Icons come from `lucide-react`, which Next.js tree-shakes automatically. |
| Images | Product photos use `next/image` with fixed sizes (lazy, no layout shift), served resized by Cloudinary (`f_auto,q_auto`), so the Next.js optimizer is rightly skipped. The other two images are a form preview and a print logo (top of page). |
| Fonts | `next/font` (self-hosted, subset, size-adjusted fallbacks). |
| Database | Prisma connection pool and indexes; Vercel `sin1` next to Neon `ap-southeast-1`. |
| Layout stability and speed | **Measured and guarded now**: `tests/e2e/security-performance.spec.ts` fails if a page jumps by more than CLS 0.1 (login, dashboard, deliveries, products, inventory, payments, reports), or if the login page's main content takes more than 2.5 s. Values are kept in the test report. |
| Real-user monitoring | **Added now**: Vercel Speed Insights (free Hobby tier) records LCP, CLS, INP and TTFB from the owner's own devices. It runs only on Vercel and never sends business data. |

**Not applicable:**

- `swcMinify`, `experimental.ppr` and `middleware.ts`: removed or renamed in Next.js 16 (already minified; Cache Components replaces PPR; `proxy.ts` is used).
- Edge runtime: Prisma, pg and Argon2 need Node.js.
- `output: 'standalone'`: that's for Docker, and Vercel builds itself.
- Redis caching and read replicas: unnecessary for one user.
- `removeConsole`: server logs are needed to find errors by reference code.

### Measured (25 Dec 2026)

Measured with a local production build on the owner's PC, against the database in Singapore. Every query crosses the Sri Lanka to Singapore link, so these are worst-case figures. On Vercel the server sits next to the database.

| Page | CLS (limit 0.1) | LCP |
|---|---|---|
| Login | 0 | 0.15 s |
| Products, Payments, Reports | 0 | 0.09–0.14 s |
| Deliveries | 0.015 | 2.4 s |
| Inventory | 0.01 | 6.3 s |
| Dashboard | 0.049 | 12.2 s |

No page jumps. The dashboard and inventory overview fill in slowly from a distant database because they run many queries. Speed Insights will show the real figures from Vercel. If the dashboard is still slow there, combining its queries is the next optimisation.

## 3. Switching on Speed Insights (owner, once)

1. Vercel → project **erp-system** → **Speed Insights** → **Enable** (Hobby: free).
2. Use the app as usual for a day.
3. The page then shows LCP, CLS, INP and TTFB per page and per device.

To turn it off, disable it in the same place. The code then loads nothing.

## 4. Checklists

**Before each deployment:**
- CI is green: lint, types, unit tests, build, and `npm audit` (high/critical).
- `npm run test:e2e` passes, including `security-performance.spec.ts`.
- A migration is applied to production before the code that needs it is merged.
- No secrets in the diff (`.env*`, keys).

**Reviewing a change:**
- Every new Server Action or route starts with `verifySession()`.
- No `dangerouslySetInnerHTML` with data, and no `$queryRawUnsafe`.
- Customer-facing data comes only from the shop-facing queries; no costs or profit.
- Errors shown to the user are plain sentences, never `error.message` from the server.
- New client components are needed for interaction; data loading stays on the server.
- Anything that streams in has a skeleton of the same size (no jump).
- New images use `ProductImage` / `next/image` with width and height.
- No new heavy dependency without a reason; check its size and audit result.

**Monthly:**
- Merge Dependabot pull requests after CI passes.
- Glance at Speed Insights and the audit log for unexpected logins or exports.

## 5. Rollback

Each change can be undone alone:
- error pages: delete the files;
- Permissions-Policy: edit `next.config.ts`;
- CI audit and Dependabot: remove the step or the file;
- Speed Insights: disable it in Vercel, or remove the component from `app/layout.tsx`.

None of them touches the database.
