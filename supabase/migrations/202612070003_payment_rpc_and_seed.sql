-- ============================================================================
-- OFFNOT ENERGY — Atomic Payment Processing, Auth Sync & Seed Data (Part 3)
-- ============================================================================

-- 1. Automatic Profile/Admin/Customer Linking on Supabase Auth Signup/Sign-In
create or replace function public.handle_auth_user_upsert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile_id uuid;
  v_email text;
  v_name text;
  v_phone text;
  v_account_type text;
begin
  v_email := lower(coalesce(new.email, new.id::text || '@users.offnot.local'));
  v_name := left(coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(v_email, '@', 1),
    'OFFNOT Customer'
  ), 120);
  v_phone := left(coalesce(new.raw_user_meta_data ->> 'phone', ''), 32);
  v_account_type := case
    when (new.raw_user_meta_data ->> 'account_type') = 'installer' then 'installer'
    else 'end_user'
  end;

  -- Reconcile existing migrated profile by email if present
  select id into v_profile_id
  from public.profiles
  where lower(email) = v_email
  limit 1;

  if v_profile_id is not null then
    update public.profiles
    set auth_user_id = new.id,
        display_name = case when display_name = '' then v_name else display_name end,
        updated_at = now()
    where id = v_profile_id;
  else
    insert into public.profiles (auth_user_id, display_name, email, phone, account_type)
    values (new.id, v_name, v_email, v_phone, v_account_type)
    returning id into v_profile_id;
  end if;

  -- Ensure customer record exists
  insert into public.customers (profile_id, full_name, email, phone, account_type)
  values (v_profile_id, v_name, v_email, v_phone, v_account_type)
  on conflict (profile_id) do update
    set email = excluded.email,
        updated_at = now();

  -- Link migrated admin_users row by email, or bootstrap super_admin for verified owner email
  update public.admin_users
  set profile_id = v_profile_id,
      updated_at = now()
  where lower(email) = v_email
    and (profile_id is null or profile_id = v_profile_id);

  if v_email = 'francisgabriel932@gmail.com' and new.email_confirmed_at is not null then
    insert into public.admin_users (profile_id, email, display_name, role, branch, active)
    values (v_profile_id, v_email, v_name, 'super_admin', 'Head Office', true)
    on conflict (profile_id) do update
      set role = 'super_admin',
          active = true,
          updated_at = now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_on_auth_user_created on auth.users;
create trigger trg_on_auth_user_created
after insert or update of email_confirmed_at on auth.users
for each row execute function public.handle_auth_user_upsert();

-- 2. Atomic Inventory Reservation & Release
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
  if p_quantity <= 0 then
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

-- 3. Idempotent Server-Verified Paystack Payment Processor (Called strictly via service_role Edge Functions)
create or replace function public.process_verified_paystack_payment(
  p_reference text,
  p_paystack_tx_id text,
  p_order_id text,
  p_amount_kobo bigint,
  p_channel text,
  p_gateway_payload jsonb,
  p_instalment_number integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_status text;
  v_existing_receipt text;
  v_order public.orders%rowtype;
  v_amount_ngn bigint;
  v_new_paid bigint;
  v_new_outstanding bigint;
  v_fully_paid boolean;
  v_receipt text;
  v_remaining_covered bigint;
  v_inst record;
  v_next_due date;
begin
  if p_amount_kobo <= 0 then
    raise exception 'Verified amount must be positive.';
  end if;
  v_amount_ngn := round(p_amount_kobo / 100.0);

  -- Lock any existing transaction row by reference for strict idempotency
  select status, receipt_number
  into v_existing_status, v_existing_receipt
  from public.payment_transactions
  where reference = p_reference
  for update;

  if v_existing_status = 'VERIFIED' then
    return jsonb_build_object(
      'idempotent', true,
      'receiptNumber', v_existing_receipt,
      'orderId', p_order_id
    );
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order % not found.', p_order_id;
  end if;

  v_receipt := coalesce(v_existing_receipt, 'RCP-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(p_reference), 1, 6)));

  insert into public.payment_transactions (
    receipt_number, reference, paystack_transaction_id, order_id, order_number, user_id,
    customer_name, customer_email, amount_ngn, amount_kobo, currency, method, channel,
    gateway_status, status, instalment_number, verified_by, verified_at, raw_gateway_payload, notes
  )
  values (
    v_receipt, p_reference, p_paystack_tx_id, v_order.id, v_order.order_number, v_order.user_id,
    v_order.customer_name, v_order.customer_email, v_amount_ngn, p_amount_kobo, 'NGN', 'paystack',
    coalesce(nullif(p_channel, ''), 'paystack'), 'success', 'VERIFIED',
    greatest(1, least(4, coalesce(p_instalment_number, 1))),
    'Paystack Server Verification', now(), p_gateway_payload, 'Server-verified Paystack payment'
  )
  on conflict (reference) do update
    set paystack_transaction_id = excluded.paystack_transaction_id,
        channel = excluded.channel,
        gateway_status = 'success',
        status = 'VERIFIED',
        verified_by = 'Paystack Server Verification',
        verified_at = now(),
        raw_gateway_payload = excluded.raw_gateway_payload,
        updated_at = now();

  v_new_paid := least(v_order.total_amount_ngn, v_order.amount_paid_ngn + v_amount_ngn);
  v_new_outstanding := greatest(0, v_order.total_amount_ngn - v_new_paid);
  v_fully_paid := (v_new_outstanding = 0);

  update public.orders
  set amount_paid_ngn = v_new_paid,
      outstanding_balance_ngn = v_new_outstanding,
      payment_status = case when v_fully_paid then 'FULLY_PAID' else 'PARTIALLY_PAID' end,
      order_status = case
        when v_fully_paid and order_status not in ('SCHEDULED_FOR_INSTALLATION', 'COMPLETED') then 'FULLY_PAID_AWAITING_DELIVERY'
        when not v_fully_paid then 'IN_INSTALMENT'
        else order_status
      end,
      delivery_authorized = case when v_fully_paid then true else delivery_authorized end,
      updated_at = now()
  where id = v_order.id;

  -- Cascade payments cleanly across instalment_payments milestones
  v_remaining_covered := v_new_paid;
  for v_inst in
    select * from public.instalment_payments
    where order_id = v_order.id
    order by instalment_number asc
    for update
  loop
    if v_remaining_covered >= v_inst.amount_due_ngn and v_inst.amount_due_ngn > 0 then
      v_remaining_covered := v_remaining_covered - v_inst.amount_due_ngn;
      update public.instalment_payments
      set amount_paid_ngn = v_inst.amount_due_ngn,
          status = 'PAID',
          paid_at = coalesce(paid_at, now()),
          payment_reference = coalesce(payment_reference, p_reference)
      where id = v_inst.id;
    elsif v_remaining_covered > 0 then
      update public.instalment_payments
      set amount_paid_ngn = v_remaining_covered,
          payment_reference = coalesce(payment_reference, p_reference)
      where id = v_inst.id;
      v_remaining_covered := 0;
    end if;
  end loop;

  select min(due_date) into v_next_due
  from public.instalment_payments
  where order_id = v_order.id and status <> 'PAID';

  update public.instalment_plans
  set amount_paid_ngn = v_new_paid,
      remaining_balance_ngn = v_new_outstanding,
      status = case when v_fully_paid then 'COMPLETED' else 'ACTIVE' end,
      next_due_date = case when v_fully_paid then null else v_next_due end
  where order_id = v_order.id;

  -- Unlock delivery & installation ONLY when 100% paid
  if v_fully_paid then
    update public.delivery_records
    set status = case when status = 'LOCKED_UNPAID' then 'READY_FOR_DISPATCH' else status end
    where order_id = v_order.id;

    update public.installation_bookings
    set status = case when status = 'LOCKED_UNPAID' then 'SCHEDULED' else status end
    where order_id = v_order.id;
  end if;

  -- Claim limited flash sale slot atomically if applicable
  if v_order.flash_sale_id is not null and v_order.flash_sale_id <> '' then
    update public.flash_sales
    set claimed_user_ids = case
          when v_order.user_id = any(claimed_user_ids) then claimed_user_ids
          else array_append(claimed_user_ids, v_order.user_id)
        end,
        claimed_count = case
          when v_order.user_id = any(claimed_user_ids) then claimed_count
          else least(max_buyers, claimed_count + 1)
        end,
        status = case
          when (not (v_order.user_id = any(claimed_user_ids))) and claimed_count + 1 >= max_buyers then 'SOLD_OUT'
          else status
        end,
        is_active = case
          when (not (v_order.user_id = any(claimed_user_ids))) and claimed_count + 1 >= max_buyers then false
          else is_active
        end
    where id = v_order.flash_sale_id
      and is_active = true
      and status = 'ACTIVE';
  end if;

  -- Update customer cumulative spend metrics
  update public.customers
  set total_spent_ngn = total_spent_ngn + v_amount_ngn
  where profile_id = v_order.user_id;

  -- Insert in-app payment confirmation notification
  insert into public.notifications (
    user_id, recipient_email, recipient_phone, type, title, message, channel, status, order_id
  )
  values (
    v_order.user_id,
    v_order.customer_email,
    v_order.customer_phone,
    case when v_fully_paid then 'FULL_PAYMENT_COMPLETED' else 'PAYMENT_VERIFIED' end,
    'Payment Confirmed (' || v_receipt || ')',
    case
      when v_fully_paid then 'Your Paystack payment of ₦' || trim(to_char(v_amount_ngn, 'FM999,999,999,990')) || ' is verified. Order ' || v_order.order_number || ' is now FULLY PAID – READY FOR DELIVERY.'
      else 'Your Paystack instalment payment of ₦' || trim(to_char(v_amount_ngn, 'FM999,999,999,990')) || ' is verified. Remaining balance: ₦' || trim(to_char(v_new_outstanding, 'FM999,999,999,990')) || '.'
    end,
    'in_app',
    'LOGGED',
    v_order.id
  );

  return jsonb_build_object(
    'idempotent', false,
    'receiptNumber', v_receipt,
    'orderId', v_order.id,
    'amountPaidNgn', v_new_paid,
    'outstandingBalanceNgn', v_new_outstanding,
    'fullyPaid', v_fully_paid
  );
end;
$$;

-- Seed 9 Product Categories
insert into public.product_categories (id, name, slug, sort_order, is_active) values
  ('cat-hybrid-inverters', 'Hybrid Inverters', 'hybrid-inverters', 1, true),
  ('cat-lithium-batteries', 'Lithium Batteries', 'lithium-batteries', 2, true),
  ('cat-tubular-batteries', 'Tubular Batteries', 'tubular-batteries', 3, true),
  ('cat-solar-panels', 'Solar Panels', 'solar-panels', 4, true),
  ('cat-solar-generators', 'Solar Generators', 'solar-generators', 5, true),
  ('cat-portable-power-stations', 'Portable Power Stations', 'portable-power-stations', 6, true),
  ('cat-solar-cables', 'Solar Cables', 'solar-cables', 7, true),
  ('cat-surge-protection-devices', 'Surge Protection Devices', 'surge-protection-devices', 8, true),
  ('cat-solar-accessories', 'Solar Accessories', 'solar-accessories', 9, true)
on conflict (id) do nothing;

-- Seed Default Role Permissions
insert into public.role_permissions (
  role, can_manage_products, can_manage_packages, can_approve_instalments,
  can_verify_payments, can_schedule_delivery, can_override_delivery_lock,
  can_manage_staff, can_edit_settings
) values
  ('super_admin', true, true, true, true, true, true, true, true),
  ('ceo', true, true, true, true, true, false, false, true),
  ('managing_director', true, true, true, true, true, false, false, true),
  ('manager', true, true, true, true, true, false, false, true),
  ('sales_rep', true, false, false, false, true, false, false, false),
  ('sales_staff', true, false, false, false, true, false, false, false),
  ('accounts_staff', false, false, false, true, false, false, false, false)
on conflict (role) do nothing;

-- Seed Store Settings (max 4 months allowed durations)
insert into public.store_settings (id, allowed_durations, default_initial_deposit_percent, monthly_markup_percent, min_product_instalment_ngn)
values ('storeConfig', array[1,2,3,4]::integer[], 40, 3.0, 100000)
on conflict (id) do nothing;
