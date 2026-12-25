# Deployment environment variables

Every variable the code actually reads (checked against all `process.env` references). **None is public**: the app has no `NEXT_PUBLIC_` variables, so nothing here is ever sent to a browser or bundled into the Android app. Placeholders: [`.env.example`](../.env.example).

Where to set them:
- **Local PC**: `.env.local` (git-ignored).
- **Vercel**: Project → Settings → Environment Variables, choosing **Production** and/or **Preview** for each value. Production and Preview must point to **different** databases (see the end of this page).
- **GitHub Actions CI**: nothing to set; the workflow uses placeholders and never connects to a database or Cloudinary.

## Application (needed by the running site)

| Variable | Purpose | Visibility | Local | Vercel Production | Vercel Preview | Required |
|---|---|---|---|---|---|---|
| `DATABASE_URL` | Neon **pooled** connection string (host contains `-pooler`), used by the app for every query | Server-only (secret) | Dev database / Neon dev branch | Production Neon branch, pooled | Preview Neon branch, pooled | **Yes** |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary account for product images | Server-only | Yes | Yes | Yes | **Yes** |
| `CLOUDINARY_API_KEY` | Cloudinary upload / delete | Server-only (secret) | Yes | Yes | Yes | **Yes** |
| `CLOUDINARY_API_SECRET` | Signs Cloudinary uploads / deletes | Server-only (secret) | Yes | Yes | Yes | **Yes** |
| `CLOUDINARY_PRODUCTS_FOLDER` | Folder for product images (default `retail-distribution/products`) | Server-only | Optional | Optional (keep default) | Recommended: `retail-distribution-preview/products`, so preview uploads never mix with real ones | No |
| `DATABASE_SCHEMA` | PostgreSQL schema (default `public`); set only by the e2e test runner for its disposable schema | Server-only | No | **Do not set** | **Do not set** | No |

Set automatically (never set by hand): `NODE_ENV` (by Next.js; `production` turns on the Secure `__Host-` session cookie), `VERCEL` (by Vercel; turns on the serverless database-pool cleanup in `lib/db/create-client.ts`).

## Not needed (and why)

| Commonly expected | Why this project doesn't use it |
|---|---|
| `AUTH_SECRET` / `NEXTAUTH_SECRET` / JWT secret | Sessions are random 256-bit tokens stored (hashed) in the database, not signed cookies; there is nothing to sign |
| `NEXT_PUBLIC_APP_URL` / `APP_URL` | The site builds no absolute URLs (links, redirects and Server Actions are same-origin). Only the Android build needs the address (`CAP_SERVER_URL`, below) |
| `DIRECT_URL` | Removed. There is one database URL, `DATABASE_URL`; the Prisma CLI derives the direct connection from it by dropping `-pooler` (`lib/db/direct-url.ts`) |

## Your PC only (CLI, tests, Android builds)

| Variable | Purpose | Visibility | Required |
|---|---|---|---|
| `DATABASE_URL` (same single variable) | For `prisma migrate deploy`, `npm run db:check`, `db:integrity`, `owner:create` and the e2e runner, set it in `.env.local` to the same Neon pooled URL; the direct connection is derived automatically | Secret | Yes, for those commands |
| `OWNER_NAME`, `OWNER_EMAIL`, `OWNER_PASSWORD` | `npm run owner:create` / `owner:reset-password` (create the owner login in a database). Set them only for that command; never on Vercel | Secret (password) | Only for those commands |
| `CAP_SERVER_URL` | Production HTTPS address loaded by the release APK (`npm run android:release`) | Not secret | Yes, for release APKs |
| `ANDROID_KEYSTORE_PROPERTIES` | Path to the signing-key properties file if not in the default place | Path (the file it points to is secret) | No |
| `ANDROID_JAVA_HOME`, `JAVA_HOME`, `ANDROID_HOME` | Java 21 / Android SDK location for Gradle (found automatically if Android Studio is installed) | Not secret | No |
| `E2E_BROWSER_CHANNEL`, `E2E_PORT`, `E2E_SCREENSHOTS`, `SKIP_BUILD` | Test-runner options (browser, port, screenshot folder, reuse build) | Not secret | No |

`E2E_BASE_URL`, `E2E_OWNER_*` are set by the test runner itself.

## Keeping Production and Preview apart

- **Database**: create two Neon branches (or projects): `production` for real records and `preview` for Vercel Preview deployments and testing. Give Vercel Production the production branch's pooled URL and Vercel Preview the preview branch's pooled URL. A preview deployment must never receive the production `DATABASE_URL`.
- **Local development and the e2e tests** should use a third branch (`dev`) rather than production. The e2e runner already works in a disposable `e2e_auth` schema that it drops afterwards, but it does so in whatever database `.env.local` points to.
- **Cloudinary**: one account; separate folders per environment through `CLOUDINARY_PRODUCTS_FOLDER`.

## Rotating a secret

1. Create the new value (Neon: reset the role password; Cloudinary: new API key pair).
2. Update it in Vercel (Production and/or Preview) and in your `.env.local`.
3. Redeploy on Vercel (environment changes apply to new deployments only).
4. Revoke the old value.
