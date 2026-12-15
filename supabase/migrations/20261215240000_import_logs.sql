-- Excel import audit log: every spreadsheet import run (products first)
-- records its file, row outcome and per-row errors so a failed import can
-- be diagnosed without re-reading the user's file.

create table if not exists public.import_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  entity_type text not null,
  file_name text,
  total_rows integer not null default 0,
  inserted_rows integer not null default 0,
  failed_rows integer not null default 0,
  status text not null default 'completed' check (status in ('running', 'completed', 'failed')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists import_logs_created_at_idx on public.import_logs (created_at desc);
create index if not exists import_logs_entity_idx on public.import_logs (entity_type, created_at desc);

alter table public.import_logs enable row level security;
grant select, insert, delete on public.import_logs to authenticated;

drop policy if exists import_logs_insert on public.import_logs;
create policy import_logs_insert on public.import_logs
  for insert to authenticated
  with check (user_id is null or user_id = (select auth.uid()));

drop policy if exists import_logs_select on public.import_logs;
create policy import_logs_select on public.import_logs
  for select to authenticated
  using (private.has_any_permission(array['settings.view', 'settings.manage']));

drop policy if exists import_logs_delete on public.import_logs;
create policy import_logs_delete on public.import_logs
  for delete to authenticated
  using (private.has_permission('settings.manage'));

comment on table public.import_logs is
  'Audit trail of spreadsheet (Excel) import runs with per-row outcomes.';
