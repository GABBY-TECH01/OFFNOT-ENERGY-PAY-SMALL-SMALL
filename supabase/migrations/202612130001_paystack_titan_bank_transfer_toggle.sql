-- ============================================================================
-- OFFNOT ENERGY: Paystack Titan Only + Super-Admin-Controlled Bank Transfer Toggle
-- ============================================================================
-- Additive, idempotent migration. Safe to run on any existing OFFNOT database.
-- Default: Manual direct bank transfer is OFF (false) unless explicitly enabled
-- by the Super Admin inside Admin Dashboard -> Settings.
-- ============================================================================

alter table if exists public.store_settings
  add column if not exists bank_transfer_enabled boolean not null default false;

comment on column public.store_settings.bank_transfer_enabled is
  'Super-admin-only toggle: when false (default), customers only pay via Paystack Titan; when true, direct manual bank transfer fallback is also available.';

-- Ensure PostgREST reloads schema cache immediately
notify pgrst, 'reload schema';
