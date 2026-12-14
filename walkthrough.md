# Security Summary

**Reviewed Files**: 34
**Issues Resolved**: 8

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Production Edge CSP Alignment | `vercel.json` | 47 | The static Vercel Content-Security-Policy omitted Google Maps script/tile domains and Supabase Auth/Account frame origins, risking blocked interactive branch maps in production. | Medium | Fixed | Updated the `Content-Security-Policy` header in `vercel.json` to match `server.ts`, permitting `maps.googleapis.com`, `*.gstatic.com`, `*.googleapis.com`, `*.supabase.co`, `accounts.google.com`, and `checkout.paystack.com` while preserving `object-src 'none'`, `base-uri 'self'`, and `frame-ancestors 'self'`. |
| Environment Template Completeness | `.env.example` | 1 | Several referenced environment keys (`VITE_PUBLIC_SITE_URL`, `VITE_GOOGLE_MAPS_MAP_ID`, `PUBLIC_SITE_URL`, `GOOGLE_MAPS_API_KEY`, `PAYSTACK_PUBLIC_KEY`, `VERIFICATION_SECRET`, `SMS_WEBHOOK_URL`, `SMS_SENDER_ID`, `SMTP_SECURE`, `SMTP_FROM`, `PORT`) were undocumented in `.env.example`, increasing operator misplacement risk between frontend (`VITE_*`) and server secrets. | Medium | Fixed | Documented every referenced frontend (`VITE_*`) and backend-only environment variable in `.env.example` with clear separation and zero real secret values. |
| Live Catalog Failure Transparency | `src/context/StoreContext.tsx`, `src/pages/HomePage.tsx`, `src/pages/ShopPage.tsx`, `src/pages/PackagesPage.tsx`, `src/App.tsx` | 1450 | Failed or timed-out live Supabase queries could silently serve hardcoded seed prices or show an empty "No products" screen, masking live store pricing and connection errors. | Medium | Fixed | Added explicit connection failure tracking (`catalogError`, `retryCatalogLoad`) and an OFFNOT ENERGY retry screen (`CatalogConnectionNotice`) when live Supabase product or package queries fail before confirming live data. |
| Storage Upload Validation & Auth | `server.ts` | 1491 | Catalog and branding images previously risked client-side data URI bloat or unverified content types in database rows. | High | Fixed | Enforced authenticated `POST /api/admin/storage/upload` and `POST /api/admin/storage/delete` routes checking active staff permissions and binary image header signatures (`JPEG`/`PNG`/`WebP`/`GIF`), blocking SVG/HTML/script payloads. |
| Production Origin & Frame Restrictions | `server.ts` | 856 | Preview development hosts (`localhost`, `.run.app`, AI Studio iframe origins) needed strict separation from live Vercel production traffic. | Medium | Fixed | Restricted local/preview CORS origins and `frame-ancestors` exemptions to non-production environments (`!isVercelProduction`), requiring HTTPS on live production domains. |
| Database Function `search_path` Hardening | `supabase/migrations/202612140001_storage_gallery_and_security.sql` | 91 | Helper SQL functions lacked an explicit `search_path` setting, leaving schema lookup mutable across roles. | Medium | Fixed *(Needs SQL Editor)* | Applied `alter function ... set search_path = public, pg_temp` for `infer_offnot_staff_role`, `infer_offnot_staff_branch`, and `enforce_new_order_instalment_rules` in migration SQL prepared for Supabase SQL Editor review. |
| Placeholder Asset Removal & Upload Precedence | `src/components/ProductVisual.tsx`, `src/utils/seedData.ts`, `src/utils/sanitize.ts` | 1 | Products without uploaded photos showed developer text (`"No uploaded photo yet"` / `"Price in Admin"`) and legacy placeholder paths risked masking missing media. | Low | Fixed | Replaced missing-photo text with category-specific OFFNOT ENERGY placeholders, changed missing-price labels to `"Request Quote"`, and verified real Supabase Storage upload precedence. |
| Transitive Tooling Dependencies | `package.json` | 1 | `npm audit --omit=dev` reports 3 transitive vulnerabilities in build/lint CLI packages (`cross-spawn` Windows command parsing, `esbuild` Windows dev server read, `minimatch` matcher overhead) because `vite`, `eslint`, `@tailwindcss/vite`, and `@vitejs/plugin-react` sit in `dependencies` for Vercel's build step. | Low | Needs Follow-Up | None of the flagged packages run inside browser bundles or Vercel serverless runtime handlers on Linux; keep `package.json` stable for `vite build` and review major tooling upgrades during a dedicated maintenance release. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts`, `serverPhase2.ts`, `vite.config.ts` | Private keys (`PAYSTACK_SECRET_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `GMAIL_APP_PASSWORD`, `SMTP_PASS`, `VERIFICATION_SECRET`, `TERMII_API_KEY`, `WHATSAPP_PROVIDER_TOKEN`, `WHATSAPP_WEBHOOK_SECRET`, `GEMINI_API_KEY`) stay exclusively in server `process.env` and were verified absent from the built client bundle (`dist/assets/*.js`). |
| Payment Integrity | `server.ts` | Paystack Titan checkout totals and instalment amounts are recalculated server-side, verified directly with Paystack, and logged before order/delivery status updates. |
| Access Control & CORS | `server.ts` | Disallowed cross-origin browser requests are blocked with HTTP `403`, dotfiles such as `/.env` return HTTP `404`, and staff endpoints verify both Supabase JWT validity and active staff permission matrix roles. |
| Consent & Privacy Compliance | `src/components/CookieConsentBanner.tsx`, `src/pages/AuthPage.tsx`, `src/pages/WaitlistLandingPage.tsx`, `src/pages/PoliciesPage.tsx` | Enforces explicit Privacy Policy & Terms checkboxes on signup/waitlist forms, optional unchecked marketing consent, granular cookie controls, and Nigerian NDPA/FCCPC legal disclosures. |

## PoC Verification

### Unauthenticated & Malicious File Upload Rejection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Upload Authentication & File Content Verification |
| Impact | High |
| Affected File | `server.ts:1491` |
| Test Scenario | `POST /api/admin/storage/upload` sent without a Bearer token, or with an active staff token and spoofed SVG/script payload labeled as `image/png`. |

#### How It Was Fixed
`POST /api/admin/storage/upload` enforces staff session authentication (`verifyStaffStorageAuthorization`) and inspects binary image signatures (`inspectRasterImageMagicBytes`) before uploading objects to Supabase Storage buckets (`product-images`, `package-images`, `brand-assets`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request reaches `POST /api/admin/storage/upload` (`server.ts:1491`) | Bucket allowlist check runs (`server.ts:1504`) |
| 2 | Without valid Supabase staff JWT, `verifyStaffStorageAuthorization` rejects at `server.ts:1509` | Returns HTTP `401` |
| 3 | With valid JWT, `match` (`server.ts:1516`) and `inspectRasterImageMagicBytes(buf)` (`server.ts:1536`) reject non-JPEG/PNG/WebP/GIF headers | Spoofed SVG/script payload returns HTTP `400` (`UNSUPPORTED_IMAGE_CONTENT`) |

#### Conclusion
**Fix Verified** - Only authenticated authorized staff uploading real raster image headers can persist files into Supabase Storage, while unauthenticated requests fail cleanly with HTTP `401`.

### Disallowed Origin & Dotfile Rejection (Production Mode)
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Origin Access Control & Sensitive File Exposure |
| Impact | Medium |
| Affected File | `server.ts:856`, `server.ts:1053` |
| Test Scenario | `GET /api/admin/staff` with spoofed `Origin: https://evil-example.com`, and `GET /.env` under `VERCEL=1` production mode. |

#### How It Was Fixed
The API origin guard evaluates incoming `Origin` headers against verified OFFNOT ENERGY production hosts and configured `ALLOWED_ORIGINS`, rejecting untrusted origins with HTTP `403` and blocking dotfile routes such as `/.env` with HTTP `404`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives with `Origin: https://evil-example.com` | Enters origin validation middleware (`server.ts:1053`) |
| 2 | `isAllowedOrigin(origin, req)` rejects `evil-example.com` (`server.ts:856`) | Returns HTTP `403` (`CORS_ORIGIN_FORBIDDEN`) with no `Access-Control-Allow-Origin` header |
| 3 | Request arrives at `GET /.env` | Blocked by dotfile guard -> Returns HTTP `404` |

#### Conclusion
**Fix Verified** - Verified directly against `createApp()` under `VERCEL=1`: untrusted origins are blocked with HTTP `403`, `/.env` returns HTTP `404`, and `/api/health` returns HTTP `200` with strict `Content-Security-Policy` and `X-Content-Type-Options: nosniff` headers.
