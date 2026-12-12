-- OFFNOT ENERGY — Phase 2 Storage Buckets, Multi-Image Galleries & Security Hardening
-- Safe, additive, non-destructive migration (preserves all customer records, orders, and existing URLs).

-- 1. Ensure multi-image gallery columns exist on products and solar_packages
alter table if exists public.products
  add column if not exists gallery_images jsonb not null default '[]'::jsonb;

alter table if exists public.solar_packages
  add column if not exists gallery_images jsonb not null default '[]'::jsonb;

-- 2. Harden Supabase Storage buckets for real product, package, and branding images
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('product-images', 'product-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  ('package-images', 'package-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  ('brand-assets', 'brand-assets', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Ensure Storage RLS allows public read for storefront catalog & active staff management
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'Public read catalog & brand images'
  ) then
    create policy "Public read catalog & brand images"
      on storage.objects for select
      to anon, authenticated
      using (bucket_id in ('product-images', 'package-images', 'brand-assets'));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'Active staff upload catalog & brand images'
  ) then
    create policy "Active staff upload catalog & brand images"
      on storage.objects for insert
      to authenticated
      with check (
        bucket_id in ('product-images', 'package-images', 'brand-assets')
        and public.is_active_staff()
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'Active staff update catalog & brand images'
  ) then
    create policy "Active staff update catalog & brand images"
      on storage.objects for update
      to authenticated
      using (
        bucket_id in ('product-images', 'package-images', 'brand-assets')
        and public.is_active_staff()
      )
      with check (
        bucket_id in ('product-images', 'package-images', 'brand-assets')
        and public.is_active_staff()
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'Active staff delete catalog & brand images'
  ) then
    create policy "Active staff delete catalog & brand images"
      on storage.objects for delete
      to authenticated
      using (
        bucket_id in ('product-images', 'package-images', 'brand-assets')
        and public.is_active_staff()
      );
  end if;
end
$$;

-- 3. Pin search_path on helper functions where missing for database hardening
do $$
begin
  if exists (select 1 from pg_proc where proname = 'infer_offnot_staff_role') then
    alter function public.infer_offnot_staff_role(text) set search_path = public;
  end if;
  if exists (select 1 from pg_proc where proname = 'infer_offnot_staff_branch') then
    alter function public.infer_offnot_staff_branch(text) set search_path = public;
  end if;
  if exists (select 1 from pg_proc where proname = 'enforce_new_order_instalment_rules') then
    alter function public.enforce_new_order_instalment_rules() set search_path = public;
  end if;
exception when others then
  raise notice 'Skipped search_path alter due to signature variance: %', sqlerrm;
end
$$;

-- Refresh PostgREST schema cache so gallery_images is immediately available
notify pgrst, 'reload schema';
