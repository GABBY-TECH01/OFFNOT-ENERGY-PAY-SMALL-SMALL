-- ============================================================================
-- OFFNOT ENERGY — Additive Inventory Release, Consume & Quantity Alignment
-- Date: 2026-12-28
-- Strict Data Preservation:
--   - Additive only (CREATE OR REPLACE FUNCTION, ADD COLUMN IF NOT EXISTS)
--   - Does NOT drop, truncate, reset, or alter any existing orders, payments,
--     customers, pricing snapshots, or inventory rows.
--   - Parameter p_product_id uses TEXT to match public.products.id and
--     public.inventory.product_id (and existing reserve_product_inventory).
-- ============================================================================

-- 1. Optional idempotency columns on public.orders to prevent double-release
--    or double-consumption of reserved stock on retries.
alter table public.orders
  add column if not exists inventory_state text
    check (inventory_state is null or inventory_state in ('RESERVED', 'RELEASED', 'CONSUMED'));

alter table public.orders
  add column if not exists inventory_state_updated_at timestamptz;

-- 2. Align public.reserve_product_inventory max per-item quantity to 100
--    (matching server.ts checkout validation) and keep row-level atomicity.
create or replace function public.reserve_product_inventory(
  p_product_id text,
  p_quantity integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stock integer;
begin
  if auth.uid() is null and auth.role() <> 'service_role' then
    raise exception 'Authentication required to reserve product inventory.';
  end if;

  if p_product_id is null or btrim(p_product_id) = '' then
    return false;
  end if;

  if p_quantity is null or p_quantity <= 0 or p_quantity > 100 then
    return false;
  end if;

  select stock_quantity into v_stock
  from public.inventory
  where product_id = p_product_id
  for update;

  if not found or v_stock < p_quantity then
    return false;
  end if;

  update public.inventory
  set stock_quantity = stock_quantity - p_quantity,
      reserved_quantity = reserved_quantity + p_quantity,
      updated_at = now()
  where product_id = p_product_id;

  return true;
end;
$$;

revoke all on function public.reserve_product_inventory(text, integer) from public, anon;
grant execute on function public.reserve_product_inventory(text, integer) to authenticated, service_role;

-- 3. Release reserved inventory back to available stock (cancellations,
--    approved refunds, and checkout rollback). Strictly service_role only.
--    Clamps reserved_quantity at >= 0 and only restores up to reserved_quantity
--    so phantom stock can never be created.
create or replace function public.release_product_inventory(
  p_product_id text,
  p_quantity integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reserved integer;
  v_release integer;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Only server service role may release reserved inventory.';
  end if;

  if p_product_id is null or btrim(p_product_id) = '' then
    return false;
  end if;

  if p_quantity is null or p_quantity <= 0 or p_quantity > 100 then
    return false;
  end if;

  select reserved_quantity into v_reserved
  from public.inventory
  where product_id = p_product_id
  for update;

  if not found then
    return false;
  end if;

  v_release := least(greatest(0, coalesce(v_reserved, 0)), p_quantity);

  update public.inventory
  set stock_quantity = stock_quantity + v_release,
      reserved_quantity = greatest(0, coalesce(reserved_quantity, 0) - v_release),
      updated_at = now()
  where product_id = p_product_id;

  return true;
end;
$$;

revoke all on function public.release_product_inventory(text, integer) from public, anon, authenticated;
grant execute on function public.release_product_inventory(text, integer) to service_role;

-- 4. Consume reserved inventory when an order is delivered/completed.
--    Clears reserved_quantity cleanly (clamped >= 0) WITHOUT re-adding to
--    stock_quantity. Strictly service_role only.
create or replace function public.consume_reserved_inventory(
  p_product_id text,
  p_quantity integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reserved integer;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Only server service role may consume reserved inventory.';
  end if;

  if p_product_id is null or btrim(p_product_id) = '' then
    return false;
  end if;

  if p_quantity is null or p_quantity <= 0 or p_quantity > 100 then
    return false;
  end if;

  select reserved_quantity into v_reserved
  from public.inventory
  where product_id = p_product_id
  for update;

  if not found then
    return false;
  end if;

  update public.inventory
  set reserved_quantity = greatest(0, coalesce(v_reserved, 0) - p_quantity),
      updated_at = now()
  where product_id = p_product_id;

  return true;
end;
$$;

revoke all on function public.consume_reserved_inventory(text, integer) from public, anon, authenticated;
grant execute on function public.consume_reserved_inventory(text, integer) to service_role;

-- Refresh PostgREST schema cache cleanly
notify pgrst, 'reload schema';
