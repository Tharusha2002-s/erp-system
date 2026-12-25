@AGENTS.md

# Retail Distribution & Inventory Management System

One owner runs a distribution business: buys from suppliers, receives goods into **batches** (GRN), delivers to shops with **manual batch selection**, invoices (Sinhala product names), collects payments, adjusts shop balances, pays suppliers, records expenses, and reads reports. Requirements: `docs/Retail_Distribution_Inventory_Management_SRS_v5.2_Cloudinary.pdf`.

## Stack

Next.js 16 App Router (Cache Components, `proxy.ts`), React 19, TypeScript, Prisma 7 (pg driver adapter, client in `lib/generated/prisma`), Neon PostgreSQL, Tailwind 4 + shadcn/ui, Cloudinary (product images, server-side only), Capacitor 9 Android shell (`android/`) loading the hosted site. Hosting target: Vercel (region `sin1`, next to Neon `ap-southeast-1`).

## Commands

```bash
npm run dev                 # local dev server
npm run lint                # ESLint
npm run typecheck           # next typegen + tsc
npm run test:unit           # node:test unit tests
npm run test:e2e            # production build + Playwright on a DISPOSABLE e2e_ schema (needs .env.local)
npm run build               # production build
npm run db:check            # read-only database health check
npm run db:integrity        # read-only reconciliation of stock / money caches (19 rules)
npm run android:debug       # debug APK (local test server via adb reverse)
npm run brand:icons         # favicon + web + Android icons (-- --logo file.png for the business logo)
```

## Rules (business and safety)

- Ask the owner before: database migrations, starting a new stage/module, deploying, creating/deleting Neon branches or databases.
- **Git workflow: work on `master` only.** Do not create feature/fix branches or pull requests, even for a single feature. Commit directly to `master` and push all changes to `origin/master`. (The GitHub repo is PUBLIC: still never commit secrets.)
- One database URL only: `DATABASE_URL` (Neon pooled). There is no `DIRECT_URL`; the Prisma CLI derives the direct connection from it (`lib/db/direct-url.ts`).
- Never reset the database, delete business records, edit applied migrations, or print/commit secrets (`.env*` except `.env.example`, keystores).
- Money is `NUMERIC(14,2)`, unit cost `(14,4)`, quantity `(14,3)`; never floats. Totals, costs, profit and balances are always computed on the server.
- Stock only comes from ACCEPTED GRN quantities; batches are never merged or averaged; deliveries take from the batch the owner chose; voids and reversals are new records, never edits.
- Customer-facing documents never show buying prices, batch costs, COGS or profit.
- Every server action / route checks the session (`verifySession` in `lib/auth/dal.ts`).
- Tests never touch real data: e2e uses a disposable `e2e_*` schema.

## Where things are

- Docs: `docs/IMPLEMENTATION-PLAN.md`, `IMPLEMENTATION-STATUS.md`, `TECHNICAL-DECISIONS.md`, stage reports (`STAGE-11-AUDIT-REPORT.md`, `STAGE-12-ANDROID-REPORT.md`, `STAGE-13A-DEPLOYMENT-READINESS-REPORT.md`, `STAGE-13A-E2E-TEST-ANALYSIS.md`), `DEPLOYMENT-ENVIRONMENT-VARIABLES.md`.
- Modules: `lib/<module>/{actions,queries,validation,rules,posting}.ts`, pages in `app/(app)/<module>`, components in `components/<module>`.
- A4 document layout (letterhead, cards, signatures, page footer): `components/reports/report-document.tsx`.
- Integrity rules: `lib/integrity/checks.ts`. Reports: `lib/reports/*`. Android helpers: `lib/native/*`.
