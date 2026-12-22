-- ============================================================================
-- OFFNOT ENERGY — Additive Compliance Schema Migration
-- Marketing Opt-In / Unsubscribe Tracking & Age Eligibility Confirmation
-- STRICTLY ADDITIVE: Zero DROP / TRUNCATE / DELETE statements.
-- ============================================================================

alter table if exists public.profiles
  add column if not exists marketing_opt_in boolean not null default false,
  add column if not exists marketing_opt_in_at timestamptz,
  add column if not exists marketing_unsubscribed_at timestamptz,
  add column if not exists age_confirmed_18_plus boolean not null default false,
  add column if not exists age_confirmed_at timestamptz;

-- Ensure index for fast opted-in campaign recipient filtering
create index if not exists idx_profiles_marketing_opt_in
  on public.profiles (marketing_opt_in)
  where marketing_opt_in = true and marketing_unsubscribed_at is null;

-- Refresh PostgREST schema cache cleanly
notify pgrst, 'reload schema';
