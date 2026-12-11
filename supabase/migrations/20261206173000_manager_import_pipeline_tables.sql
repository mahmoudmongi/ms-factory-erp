-- Manager import pipeline tables (private.manager_import_batches,
-- manager_import_source_rows, manager_import_control_totals,
-- manager_import_exceptions).
--
-- These tables were originally created on QA by the file-less
-- qa_foundation_* migrations and were never captured in a repository
-- migration file, so every later Manager-import migration assumes they
-- exist. This file reconstructs their exact QA definitions (columns,
-- defaults, primary-key / unique / foreign-key constraints) so fresh
-- databases and production can apply the dependent migrations
-- (secure_private_manager_import_tables_rls, manager_import_entity_mapping,
-- and the staging RPC chain).
--
-- Idempotent: create table if not exists with the same constraint names.
-- On QA, where the tables already exist, this migration is a no-op.
-- Row-level security is enabled by the following migration
-- (20261206173813_secure_private_manager_import_tables_rls) exactly as on QA;
-- manager_import_exceptions intentionally has RLS disabled, matching QA.

create table if not exists private.manager_import_batches (
  id uuid not null default gen_random_uuid(),
  source_filename text not null,
  source_sha256 text not null,
  sheet_name text not null,
  source_format text not null,
  payload_encoding text not null,
  payload_gzip bytea,
  source_row_count integer not null,
  source_column_count integer not null,
  transaction_group_count integer not null,
  date_from date,
  date_to date,
  base_currency text not null default 'EGP',
  imported_by uuid,
  imported_at timestamptz not null default now(),
  parse_status text not null default 'staged',
  parse_notes jsonb not null default '{}'::jsonb,
  constraint manager_import_batches_pkey primary key (id),
  constraint manager_import_batches_source_sha256_key unique (source_sha256)
);

create table if not exists private.manager_import_source_rows (
  batch_id uuid not null references private.manager_import_batches(id) on delete cascade,
  source_row_number integer not null,
  document_type text,
  document_subtype text,
  document_number_hint text,
  raw_cells jsonb not null,
  imported_entity_id uuid,
  constraint manager_import_source_rows_pkey primary key (batch_id, source_row_number)
);

create table if not exists private.manager_import_control_totals (
  batch_id uuid not null references private.manager_import_batches(id) on delete cascade,
  document_type text not null,
  document_subtype text not null,
  transaction_count integer not null,
  source_row_count integer not null,
  debit_total numeric(18, 2) not null,
  credit_total numeric(18, 2) not null,
  unmarked_detail_rows integer not null default 0,
  constraint manager_import_control_totals_pkey primary key (batch_id, document_type, document_subtype)
);

create table if not exists private.manager_import_exceptions (
  id uuid not null default gen_random_uuid(),
  batch_id uuid not null,
  source_key text not null,
  kind text not null,
  error text not null,
  created_at timestamptz not null default now(),
  constraint manager_import_exceptions_pkey primary key (id)
);
