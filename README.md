# Retail Distribution & Inventory Management

A web app (and Android app) for a single-owner distribution business: purchases, goods received into **batches** (GRN), shop deliveries with **manual batch selection**, invoices with Sinhala product names, shop payments and balance adjustments, supplier payments, expenses, cashbook and reports. Requirements: `docs/Retail_Distribution_Inventory_Management_SRS_v5.2_Cloudinary.pdf`.

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Prisma 7 · Neon PostgreSQL · Tailwind CSS + shadcn/ui · Cloudinary · Capacitor (Android) · hosted on Vercel.

## Local setup

```bash
npm install                    # also generates the Prisma client
cp .env.example .env.local     # fill in your own values (never commit .env.local)
npm run dev                    # http://localhost:3000
```

Every variable is explained in [`docs/DEPLOYMENT-ENVIRONMENT-VARIABLES.md`](docs/DEPLOYMENT-ENVIRONMENT-VARIABLES.md).

## Commands

| Command | What it does |
|---|---|
| `npm run lint` · `npm run typecheck` · `npm run test:unit` | Code checks (also run by GitHub Actions) |
| `npm run test:e2e` | Production build + browser tests on a disposable database schema |
| `npm run build` | Production build |
| `npm run db:check` · `npm run db:integrity` | Read-only database health and reconciliation checks |
| `npm run android:debug` · `npm run android:release` | Android APK builds |
| `npm run brand:icons [-- --logo logo.png]` | Favicon, web icons and Android icons from the app mark or the business logo |

## Documentation

- Deployment: [`docs/STAGE-13A-DEPLOYMENT-READINESS-REPORT.md`](docs/STAGE-13A-DEPLOYMENT-READINESS-REPORT.md)
- Plan and status: [`docs/IMPLEMENTATION-PLAN.md`](docs/IMPLEMENTATION-PLAN.md), [`docs/IMPLEMENTATION-STATUS.md`](docs/IMPLEMENTATION-STATUS.md)
- Design decisions: [`docs/TECHNICAL-DECISIONS.md`](docs/TECHNICAL-DECISIONS.md)
- Android: [`docs/STAGE-12-ANDROID-REPORT.md`](docs/STAGE-12-ANDROID-REPORT.md)
