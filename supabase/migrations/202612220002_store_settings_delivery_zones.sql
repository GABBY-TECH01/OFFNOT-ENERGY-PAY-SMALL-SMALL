-- ============================================================================
-- OFFNOT ENERGY — Additive Store Settings Migration
-- Super Admin Editable Checkout Delivery Zone Fees
-- STRICTLY ADDITIVE: Zero DROP / TRUNCATE / DELETE statements.
-- Historical orders keep their locked delivery_fee_ngn values untouched.
-- ============================================================================

alter table if exists public.store_settings
  add column if not exists delivery_zones jsonb not null default '[
    {"id":"ibadan_metro","label":"Ibadan Metropolis Delivery","fee":15000,"state":"Oyo State"},
    {"id":"southwest_express","label":"Oyo / Ogun / Lagos / Osun Express","fee":35000,"state":"South West"},
    {"id":"nationwide_logistics","label":"Nationwide Logistics Delivery","fee":65000,"state":"Nigeria Nationwide"}
  ]'::jsonb,
  add column if not exists delivery_zones_updated_at timestamptz,
  add column if not exists delivery_zones_updated_by text;

update public.store_settings
set delivery_zones = '[
  {"id":"ibadan_metro","label":"Ibadan Metropolis Delivery","fee":15000,"state":"Oyo State"},
  {"id":"southwest_express","label":"Oyo / Ogun / Lagos / Osun Express","fee":35000,"state":"South West"},
  {"id":"nationwide_logistics","label":"Nationwide Logistics Delivery","fee":65000,"state":"Nigeria Nationwide"}
]'::jsonb
where delivery_zones is null
   or jsonb_typeof(delivery_zones) <> 'array'
   or jsonb_array_length(delivery_zones) = 0;

-- Refresh PostgREST schema cache cleanly
notify pgrst, 'reload schema';
