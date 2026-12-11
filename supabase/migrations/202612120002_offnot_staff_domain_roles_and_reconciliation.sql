-- ============================================================================
-- OFFNOT ENERGY — Staff Domain Reconciliation (@offnotenergy.com),
-- CEO & Simon (Managing Director) Role Assignment, and Customer Separation
-- Idempotent additive migration: preserves all orders, payments, products, and customer accounts.
-- ============================================================================

-- 1. Deterministic SQL role inference for @offnotenergy.com staff accounts
create or replace function public.infer_offnot_staff_role(
  p_email text,
  p_display_name text default '',
  p_existing_role text default null
)
returns text
language plpgsql
immutable
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_local text := split_part(v_email, '@', 1);
  v_name text := lower(trim(coalesce(p_display_name, '')));
begin
  if p_existing_role = 'super_admin' then
    return 'super_admin';
  end if;

  -- CEO role assignment
  if v_local = 'ceo'
     or v_local like 'ceo.%'
     or v_local like 'ceo\_%' escape '\'
     or v_local like 'ceo-%'
     or v_local ~ '(^|[._-])ceo([._-]|$)'
     or v_name ~ '\bceo\b'
     or v_name like '%chief executive%' then
    return 'ceo';
  end if;

  -- Simon -> Managing Director (and explicit MD accounts)
  if v_local like '%simon%'
     or v_name ~ '\bsimon\b'
     or v_local = 'md'
     or v_local like 'md.%'
     or v_local like 'md\_%' escape '\'
     or v_local like 'md-%'
     or v_local like '%managing%'
     or v_name like '%managing director%' then
    return 'managing_director';
  end if;

  if p_existing_role in ('ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff') then
    return p_existing_role;
  end if;

  if v_local like '%manager%' or v_name ~ '\bmanager\b' then
    return 'manager';
  end if;

  if v_local like '%account%' or v_local like '%finance%' or v_local like '%audit%' or v_name like '%account%' then
    return 'accounts_staff';
  end if;

  return 'sales_rep';
end;
$$;

create or replace function public.infer_offnot_staff_branch(
  p_email text,
  p_display_name text,
  p_role text,
  p_existing_branch text default null
)
returns text
language plpgsql
immutable
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_local text := split_part(v_email, '@', 1);
  v_name text := lower(trim(coalesce(p_display_name, '')));
  v_branch text := trim(coalesce(p_existing_branch, ''));
begin
  if p_role in ('super_admin', 'ceo', 'managing_director') then
    return 'Head Office';
  end if;
  if v_local like '%dalute%' or v_name like '%dalute%' then
    return 'OFFNOT ENERGY — DALUTE BRANCH';
  end if;
  if v_local like '%dugbe%' or v_name like '%dugbe%' then
    return 'OFFNOT ENERGY — DUGBE BRANCH';
  end if;
  if v_branch <> '' then
    return v_branch;
  end if;
  return 'Head Office';
end;
$$;

-- 2. Make current_admin_role() resilient by matching profile_id OR verified email
create or replace function public.current_admin_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select a.role
  from public.admin_users a
  left join public.profiles p on p.id = a.profile_id
  where a.active = true
    and coalesce(p.disabled, false) = false
    and (
      p.auth_user_id = auth.uid()
      or (
        lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and coalesce((auth.jwt() ->> 'email_verified')::boolean, false) = true
      )
    )
  limit 1;
$$;

-- 3. Reconcile ALL existing @offnotenergy.com users from auth.users & profiles into admin_users
do $$
declare
  v_rec record;
  v_profile_id uuid;
  v_admin_id uuid;
  v_existing_role text;
  v_existing_branch text;
  v_target_role text;
  v_target_branch text;
  v_display_name text;
begin
  -- Step A: Ensure every auth.users row ending with @offnotenergy.com has a profiles row
  for v_rec in
    select
      u.id as auth_uid,
      lower(trim(u.email)) as clean_email,
      coalesce(
        nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
        nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
        nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
        split_part(lower(trim(u.email)), '@', 1)
      ) as meta_name,
      coalesce(trim(u.raw_user_meta_data ->> 'phone'), '') as meta_phone
    from auth.users u
    where lower(trim(coalesce(u.email, ''))) like '%@offnotenergy.com'
  loop
    select id into v_profile_id
    from public.profiles
    where auth_user_id = v_rec.auth_uid or lower(email) = v_rec.clean_email
    limit 1;

    if v_profile_id is null then
      insert into public.profiles (auth_user_id, display_name, email, phone, account_type, waitlist_status)
      values (v_rec.auth_uid, v_rec.meta_name, v_rec.clean_email, v_rec.meta_phone, 'end_user', 'ACTIVE')
      returning id into v_profile_id;
    else
      update public.profiles
      set auth_user_id = coalesce(auth_user_id, v_rec.auth_uid),
          display_name = case when trim(coalesce(display_name, '')) = '' then v_rec.meta_name else display_name end,
          waitlist_status = 'ACTIVE',
          updated_at = now()
      where id = v_profile_id;
    end if;
  end loop;

  -- Step B: Convert every profiles row ending with @offnotenergy.com into an active staff member
  for v_rec in
    select id as profile_id, lower(trim(email)) as clean_email, display_name
    from public.profiles
    where lower(trim(coalesce(email, ''))) like '%@offnotenergy.com'
  loop
    v_admin_id := null;
    v_existing_role := null;
    v_existing_branch := null;

    select id, role, branch into v_admin_id, v_existing_role, v_existing_branch
    from public.admin_users
    where lower(email) = v_rec.clean_email or profile_id = v_rec.profile_id
    limit 1;

    v_display_name := coalesce(nullif(trim(v_rec.display_name), ''), split_part(v_rec.clean_email, '@', 1));
    v_target_role := public.infer_offnot_staff_role(v_rec.clean_email, v_display_name, v_existing_role);
    v_target_branch := public.infer_offnot_staff_branch(v_rec.clean_email, v_display_name, v_target_role, v_existing_branch);

    if v_admin_id is not null then
      update public.admin_users
      set profile_id = v_rec.profile_id,
          email = v_rec.clean_email,
          display_name = case when trim(coalesce(display_name, '')) = '' then v_display_name else display_name end,
          role = v_target_role,
          branch = v_target_branch,
          active = true,
          updated_at = now()
      where id = v_admin_id;
    else
      insert into public.admin_users (profile_id, email, display_name, role, branch, active)
      values (v_rec.profile_id, v_rec.clean_email, v_display_name, v_target_role, v_target_branch, true);
    end if;
  end loop;

  -- Step C: Also enforce CEO & Simon (Managing Director) roles across any existing admin_users rows
  update public.admin_users a
  set role = public.infer_offnot_staff_role(a.email, a.display_name, a.role),
      branch = public.infer_offnot_staff_branch(
        a.email,
        a.display_name,
        public.infer_offnot_staff_role(a.email, a.display_name, a.role),
        a.branch
      ),
      active = true,
      updated_at = now()
  where lower(trim(coalesce(a.email, ''))) like '%@offnotenergy.com'
     or lower(trim(coalesce(a.display_name, ''))) ~ '\b(ceo|simon)\b';

  -- Step D: Remove active staff & @offnotenergy.com rows from public.customers
  delete from public.customers c
  where lower(trim(coalesce(c.email, ''))) like '%@offnotenergy.com'
     or exists (
       select 1
       from public.admin_users a
       where a.active = true
         and (a.profile_id = c.profile_id or lower(a.email) = lower(c.email))
     );
end $$;

-- 4. Update handle_auth_user_upsert() trigger so @offnotenergy.com staff are routed cleanly
create or replace function public.handle_auth_user_upsert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_name text;
  v_phone text;
  v_account_type text;
  v_profile_id uuid;
  v_admin_id uuid;
  v_existing_admin_role text;
  v_existing_admin_branch text;
  v_is_staff boolean := false;
  v_target_role text;
  v_target_branch text;
begin
  v_email := lower(coalesce(new.email, ''));
  v_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    split_part(v_email, '@', 1),
    'OFFNOT User'
  );
  v_phone := coalesce(trim(new.raw_user_meta_data ->> 'phone'), '');
  v_account_type := case
    when (new.raw_user_meta_data ->> 'account_type') = 'installer' then 'installer'
    else 'end_user'
  end;

  select id into v_profile_id
  from public.profiles
  where auth_user_id = new.id or lower(email) = v_email
  limit 1;

  select id, role, branch into v_admin_id, v_existing_admin_role, v_existing_admin_branch
  from public.admin_users
  where lower(email) = v_email or (v_profile_id is not null and profile_id = v_profile_id)
  limit 1;

  -- Check if user is an @offnotenergy.com staff account (verified email or existing migrated profile/admin row)
  if v_existing_admin_role is not null
     or v_email = 'francisgabriel932@gmail.com'
     or (v_email like '%@offnotenergy.com' and (new.email_confirmed_at is not null or v_profile_id is not null)) then
    v_is_staff := true;
  end if;

  if v_profile_id is not null then
    update public.profiles
    set auth_user_id = new.id,
        display_name = case when trim(coalesce(display_name, '')) = '' then v_name else display_name end,
        account_type = case when v_is_staff then 'end_user' else account_type end,
        waitlist_status = case when v_is_staff then 'ACTIVE' else waitlist_status end,
        updated_at = now()
    where id = v_profile_id;
  else
    insert into public.profiles (auth_user_id, display_name, email, phone, account_type, waitlist_status)
    values (
      new.id,
      v_name,
      v_email,
      v_phone,
      case when v_is_staff then 'end_user' else v_account_type end,
      case when v_is_staff then 'ACTIVE' else 'WAITLIST' end
    )
    returning id into v_profile_id;
  end if;

  if v_email = 'francisgabriel932@gmail.com' and new.email_confirmed_at is not null then
    if v_admin_id is not null then
      update public.admin_users
      set profile_id = v_profile_id,
          role = 'super_admin',
          branch = 'Head Office',
          active = true,
          updated_at = now()
      where id = v_admin_id;
    else
      insert into public.admin_users (profile_id, email, display_name, role, branch, active)
      values (v_profile_id, v_email, v_name, 'super_admin', 'Head Office', true)
      on conflict (profile_id) do update
        set role = 'super_admin',
            active = true,
            updated_at = now();
    end if;
    delete from public.customers where profile_id = v_profile_id or lower(email) = v_email;
    return new;
  end if;

  if v_is_staff then
    v_target_role := public.infer_offnot_staff_role(v_email, v_name, v_existing_admin_role);
    v_target_branch := public.infer_offnot_staff_branch(v_email, v_name, v_target_role, v_existing_branch);

    if v_admin_id is not null then
      update public.admin_users
      set profile_id = v_profile_id,
          email = v_email,
          display_name = case when trim(coalesce(display_name, '')) = '' then v_name else display_name end,
          role = v_target_role,
          branch = v_target_branch,
          active = true,
          updated_at = now()
      where id = v_admin_id;
    else
      insert into public.admin_users (profile_id, email, display_name, role, branch, active)
      values (v_profile_id, v_email, v_name, v_target_role, v_target_branch, true)
      on conflict (profile_id) do update
        set role = public.infer_offnot_staff_role(v_email, v_name, public.admin_users.role),
            branch = public.infer_offnot_staff_branch(v_email, v_name, public.infer_offnot_staff_role(v_email, v_name, public.admin_users.role), public.admin_users.branch),
            active = true,
            updated_at = now();
    end if;

    delete from public.customers where profile_id = v_profile_id or lower(email) = v_email;
  else
    -- Regular customer account
    insert into public.customers (profile_id, full_name, email, phone, account_type)
    values (v_profile_id, v_name, v_email, v_phone, v_account_type)
    on conflict (profile_id) do update
      set email = excluded.email,
          updated_at = now();
  end if;

  return new;
end;
$$;
