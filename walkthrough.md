# Security Summary

**Reviewed Files**: 26
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Storage Upload Validation & Auth | `server.ts` | 1491 | Catalog and branding images previously risked client-side data URI bloat or unverified content types in database rows. | High | Fixed | Added authenticated `POST /api/admin/storage/upload` and `POST /api/admin/storage/delete` routes enforcing active staff role permissions and binary magic-byte inspection (`JPEG`/`PNG`/`WebP`/`GIF`), blocking SVG/HTML/script payloads. |
| Production Origin & Frame Restrictions | `server.ts` | 856 | Preview development hosts (`localhost`, `.run.app`, AI Studio iframe origins) needed isolation from live Vercel production traffic. | Medium | Fixed | Gated local/preview origins and `frame-ancestors` relaxation to non-production builds (`!isVercelProduction`), requiring HTTPS on Vercel production and tightening `frame-ancestors 'self'`. |
| Static Edge CSP Header | `vercel.json` | 45 | Static deployments relied primarily on runtime headers without an explicit Vercel edge Content-Security-Policy header. | Medium | Fixed | Added a production `Content-Security-Policy` header in `vercel.json` restricting scripts, styles, fonts, connections, objects, and framing strictly to verified OFFNOT ENERGY, Supabase, and Paystack domains. |
| Database Function `search_path` Hardening | `supabase/migrations/202612140001_storage_gallery_and_security.sql` | 91 | Three helper SQL functions lacked an explicit `search_path` setting, leaving schema lookup mutable across roles. | Medium | Fixed | Applied `alter function ... set search_path = public, pg_temp` for `infer_offnot_staff_role`, `infer_offnot_staff_branch`, and `enforce_new_order_instalment_rules`. *(Needs SQL Editor execution on live Supabase.)* |
| Payment Gateway Hygiene | `src/pages/PoliciesPage.tsx`, `src/pages/CheckoutPage.tsx`, `src/pages/HomePage.tsx` | 29 | Stale customer-facing copy still referenced Flutterwave even though Paystack Titan is the sole configured online gateway. | Low | Fixed | Removed all user-facing Flutterwave references across customer pages, FAQs, and checkout copy so only Paystack Titan and admin-controlled bank transfer are shown. |
| Placeholder Asset Removal & Upload Precedence | `src/utils/seedData.ts`, `src/utils/sanitize.ts`, `src/pages/AdminDashboardPage.tsx` | 58 | Legacy `/assets/products/*.jpg` AI placeholder paths persisted in seed defaults and fallback thumbnails, risking masked broken uploads or overwritten staff photos on catalog sync. | Medium | Fixed | Deleted `/src/assets/images/` and `/public/assets/products/`, filtered legacy placeholder paths in `sanitizeCatalogImageUrl`, stored real uploads in Supabase Storage buckets, and switched sync/seed writes to `ignoreDuplicates: true`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts`, `serverPhase2.ts` | Private keys (`PAYSTACK_SECRET_KEY`, `RESEND_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) remain strictly server-side in `process.env` and never appear in the built client bundle. |
| Payment Integrity | `server.ts` | Paystack Titan checkout amounts and instalment totals are recomputed server-side, verified against Paystack's API, and recorded idempotently before delivery lock changes. |
| Access Control & CORS | `server.ts` | Disallowed cross-origin browser requests are blocked with HTTP `403`, and staff storage endpoints verify both Supabase JWT validity and active staff permission matrix roles before access. |
| Consent & Privacy Compliance | `src/components/CookieConsentBanner.tsx`, `src/pages/AuthPage.tsx`, `src/pages/WaitlistLandingPage.tsx`, `src/pages/PoliciesPage.tsx` | Enforces explicit Privacy Policy & Terms acceptance checkboxes on registration/waitlist forms, optional unchecked marketing consent, granular cookie settings, and Nigerian NDPA/FCCPC legal disclosures across routes. |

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
`POST /api/admin/storage/upload` enforces staff session authentication (`verifyStaffStorageAuthorization`) and parses raw binary headers (`inspectRasterImageMagicBytes`) before uploading objects to Supabase Storage buckets (`product-images`, `package-images`, `brand-assets`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request reaches `POST /api/admin/storage/upload` (`server.ts:1491`) | Bucket allowlist check runs (`server.ts:1504`) |
| 2 | Without valid Supabase staff JWT, `verifyStaffStorageAuthorization` rejects at `server.ts:1509` | Returns HTTP `401` (verified via live `curl` check) |
| 3 | With valid JWT, `match` (`server.ts:1516`) & `inspectRasterImageMagicBytes(buf)` (`server.ts:1536`) reject non-JPEG/PNG/WebP/GIF headers | Spoofed SVG/script payload returns HTTP `400` (`UNSUPPORTED_IMAGE_CONTENT`) |

#### Conclusion
**Fix Verified** - Only authenticated authorized staff uploading real raster image headers can persist files into Supabase Storage, while unauthenticated requests fail cleanly with HTTP `401`.

### Disallowed Origin Rejection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Origin Access Control |
| Impact | Medium |
| Affected File | `server.ts:856` |
| Test Scenario | `POST /api/admin/storage/upload` with spoofed `Origin: https://evil.example`. |

#### How It Was Fixed
The API origin guard checks incoming `Origin` headers against verified OFFNOT ENERGY production hosts, configured environment origins, and (outside Vercel production) local/preview origins, returning HTTP `403` for untrusted sites.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives with `Origin: https://evil.example` | Enters origin validation middleware (`server.ts:1053`) |
| 2 | `isAllowedOrigin(origin, req)` rejects `evil.example` (`server.ts:856`) | Middleware aborts before route handler runs |
| 3 | Server response | Returns HTTP `403` (verified via live `curl` check) |

#### Conclusion
**Fix Verified** - Untrusted third-party browser origins cannot invoke state-changing API endpoints.
