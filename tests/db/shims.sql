-- Supabase-managed objects that are NOT present as DDL in supabase/migrations.
-- They exist in the live Supabase project but must be recreated here so the
-- migration history can be replayed on a clean disposable Postgres instance.
-- Test-only: never apply this file to a real Supabase project.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create or replace function auth.uid()
returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- Bootstrap identity used by 20261204151544_grant_super_admin...
insert into auth.users (id, email, email_confirmed_at)
values ('bb66d16a-a0b4-4504-b63a-d1f3d62e589b', 'admin@example.test', now())
on conflict (id) do nothing;

create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id),
  name text not null
);
create or replace function storage.foldername(name text)
returns text[] language sql immutable
as $$ select string_to_array(name, '/') $$;
create or replace function storage.filename(name text)
returns text language sql immutable
as $$ select regexp_replace(name, '^.*/', '') $$;

create schema if not exists private;

-- Manager import tables created directly in the live project; missing from migrations.
create table if not exists private.manager_import_batches (
  id uuid primary key default gen_random_uuid(),
  source_format text,
  parse_status text,
  parse_notes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create table if not exists private.manager_import_control_totals (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid,
  source_total numeric,
  note text
);
create table if not exists private.manager_legacy_production_order_conversion (
  id uuid primary key default gen_random_uuid(),
  source_order_id text,
  target_job_id uuid,
  subcontract_job_id uuid,
  legacy_planned_quantity numeric,
  legacy_source_status text
);
create table if not exists private.manager_import_source_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid,
  source_row_number integer,
  document_type text,
  document_subtype text,
  raw_cells jsonb not null default '{}'::jsonb,
  unique (batch_id, source_row_number)
);
create table if not exists public.custom_field_definitions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  entity_type text not null,
  field_key text not null,
  field_type text not null default 'text',
  is_active boolean not null default true,
  is_required boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists public.custom_field_values (
  id uuid primary key default gen_random_uuid(),
  field_id uuid not null references public.custom_field_definitions(id) on delete cascade,
  entity_id uuid not null,
  value jsonb
);
create or replace function private.resolve_custom_field_scope(p_entity_type text, p_entity_id uuid)
returns table (branch_id uuid, organization_id uuid, manage_permission text)
language sql stable
as $$ select null::uuid, null::uuid, 'settings.manage'::text $$;

-- Live-project objects that were created outside the committed migration history.
create table if not exists public.wallet_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid,
  code text not null,
  name_ar text not null,
  name_en text not null,
  gl_account_id uuid,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.fixed_assets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  asset_code text not null,
  name_ar text not null,
  name_en text not null,
  acquisition_date date,
  in_service_date date,
  acquisition_cost numeric(20,4) not null default 0,
  residual_value numeric(20,4) not null default 0,
  useful_life_months integer not null default 1,
  asset_account_id uuid,
  accumulated_depreciation_account_id uuid,
  depreciation_expense_account_id uuid,
  cost_center_id uuid,
  created_by uuid,
  status text not null default 'active',
  accumulated_depreciation numeric(20,4) not null default 0,
  created_at timestamptz not null default now()
);
