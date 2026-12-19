# OFFNOT ENERGY — Versioned SQL Migration Backups

This directory stores immutable versioned backup snapshots of approved additive SQL migrations alongside the primary migration history in `supabase/migrations/`.

## Preservation Rules
- Never overwrite or delete previous files in `supabase/migrations/` or `supabase/backups/`.
- Every new repair or schema change must be saved with a new UTC version timestamp (`YYYYMMDDNNNN_<slug>.sql`).
- Storing a file here does **not** mean it has been executed against the live Supabase database. Always verify live execution separately in the Supabase SQL Editor using the read-only diagnostic queries.

## Latest Snapshot
- `202612180001_complete_additive_schema_and_referral_repair.sql`
  - Status: Generated locally, **not yet executed against live Supabase**
  - Purpose: Additive repair for `staff_referral_codes`, `customer_referral_codes`, `customer_registration_attributions`, `customer_activation_tokens`, `product_change_requests`, `pricing_rate_audit_logs`, `payment_verification_audit`, `launch_audit_logs`, `launch_notification_jobs`, `product_categories`, referral columns, `ON DELETE SET NULL` history preservation, generators, RLS, grants, and realtime publication.
