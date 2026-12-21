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
  source_sha256 text,
  imported_by uuid,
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
-- Custom fields, electronic wallets and fixed assets used to be live-project-only
-- objects. Their DDL is now committed as real migrations
-- (20261207110534 custom fields, 20261208091818 wallet accounts,
-- 20261207070408 fixed assets), so the shim tables were removed: keeping them
-- would mask migration drift and make the replay pass against a fake schema.
