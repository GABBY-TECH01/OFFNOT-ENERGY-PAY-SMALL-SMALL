# Security Summary

OFFNOT ENERGY now runs exclusively on Supabase Authentication and Supabase PostgreSQL across the frontend, Express backend (`server.ts`), Vercel serverless handler (`api/index.ts`), and shared pricing engine (`src/shared/instalmentPricing.ts`). All legacy Firebase SDK dependencies, configuration files, rule files, hardcoded owner credentials, and offline service-worker caches have been removed.

## Key Protections Applied

- **Single Trusted Backend & Authentication**: Every authenticated user action (`/api/auth/supabase-context`, `/api/orders/checkout`, `/api/admin/pricing-config`, `/api/admin/staff-provision`, and payment verification routes) validates Supabase Bearer JWTs server-side against Supabase Auth before reading or writing records. Legacy unverified bridge and bootstrap endpoints were removed.
- **Role-Based Access Control (RBAC)**: Only active management roles (`super_admin`, `ceo`, `managing_director`, `manager`, or roles explicitly granted `can_edit_settings`) can modify instalment pricing rules. Only `super_admin` can provision staff login accounts. Non-management staff and unauthenticated requests are rejected with `401` or `403`.
- **Server-Authoritative Non-Compounded Pricing**: Product prices, flash-sale discounts, delivery fees, installation fees, and duration-based instalment service charges are resolved server-side from Supabase catalog records and stored settings—never trusted from client totals. Service charges are applied once against the original product price (`Service Charge = Original Price × Approved % / 100`), divided evenly in whole Naira/kobo across payment periods, with only the final period adjusted for rounding remainders so instalments always sum to the exact total repayment.
- **Checkout Idempotency, Rollback & Schema Resilience**: Duplicate checkout submissions using the same `idempotencyKey` replay the original order without creating duplicate records. If saving line items, instalment schedules, delivery lock records, or bank transfer entries fails mid-checkout, `rollbackOrder()` deletes the partial order and child rows. Direct writes to `store_settings` automatically mirror `_instalmentPricingConfig` inside `hero_config` and retry cleanly if `instalment_pricing_config` is absent in PostgREST's schema cache (`PGRST204` / `42703`).
- **Safe Public Runtime Configuration & Supply-Chain Cleanup**: Only browser-safe public settings (HTTPS Supabase URL, publishable key, public gateway keys, public site URL) are exposed via `/api/public-config`. Secret keys (`SUPABASE_SECRET_KEY`, `PAYSTACK_SECRET_KEY`, `FLUTTERWAVE_SECRET_KEY`, `RESEND_API_KEY`) stay strictly server-side. Obsolete Firebase and PWA packages (`432` packages) were removed and `esbuild` version constraints were aligned with Vite and `tsx`.

---

## PoC Verification

All checks below were executed locally in the workspace after the final dependency and server edits:

1. **Zero Firebase / Hardcoded Owner Email Scan**:
   - Searched `src/`, `server.ts`, `api/`, `package.json`, and `vite.config.ts` for any active Firebase/Firestore symbols, legacy migration paths, or hardcoded owner emails: **0 matches**.
   - Built production bundle (`vite build`) and scanned `dist/`: **0 matches** (`✓ built in 1.92s`).
2. **TypeScript & Dependency Verification**:
   - `npm install --no-audit --no-fund` resolved cleanly after aligning `esbuild` (`^0.27.0`), pruning `432` legacy Firebase/PWA packages from `node_modules` and `package-lock.json`.
   - `npx tsc --noEmit` completed with **0 errors**.
   - `npx esbuild api/index.ts --bundle --platform=node --format=esm` produced a clean `1.3mb` serverless bundle in `122ms` with dev-only Vite modules excluded.
3. **Automated Backend HTTP & Pricing Test Suite (11/11 Passed)**:
   Executed against `createApp()` connected to an in-process local mock Supabase Auth + PostgREST server:
   - `GET /api/health`, `GET /api/supabase/health`, and `GET /api/public-config` returned `200` with `authProviders.google: true` and no leaked server secrets.
   - Removed legacy routes (`/api/auth/google-bridge`, `/api/auth/super-admin-bootstrap`, `/api/admin/migrate-firebase-json`) all returned `404`.
   - `POST /api/admin/pricing-config` rejected unauthenticated calls (`401`) and `sales_rep` callers (`403`), allowed `super_admin` (`200`), automatically persisted `_instalmentPricingConfig` inside `hero_config` under simulated `PGRST204`, and recorded both pricing and general audit logs.
   - `POST /api/orders/checkout` rejected unauthenticated callers (`401`), verified Pay Once (`0%` charge), Monthly 3-month (`9%` single non-compounded charge on ₦1,000,000 = ₦1,090,000 across 3 equal periods), Weekly 4-week (`4%` single charge = ₦1,040,000 across 4 periods), and odd-remainder rounding (`₦105,001` split across 2 periods = `₦52,500 + ₦52,501`), confirmed `idempotencyKey` replay (`200 idempotent: true` with no duplicate order), verified `PGRST204` missing-column fallback, and verified orphan row rollback on child table failure (`500`).
4. **Live Supabase SQL Migration Note**:
   - Live remote Supabase database execution requires running `supabase/migrations/202612110001_checkout_atomic_rpc_and_idempotency.sql` (and the updated Schema Setup SQL Parts 1–3 from Admin Dashboard) in the production Supabase SQL Editor. Until run remotely, the verified runtime fallbacks prevent `PGRST204` errors in production.
