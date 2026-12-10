-- Application error log (شاشة سجل الأخطاء inside Settings).
-- Any uncaught programming error in the ERP client (window.onerror,
-- unhandled promise rejections, React boundary crashes) is recorded here so
-- the administrator can review it daily, fix the cause, then clear the log.
-- Every signed-in user may append their own errors; only users with settings
-- permission can read the log, and only settings managers can clear it.
create table if not exists public.error_logs (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  level text not null default 'error' check (level in ('error', 'warning')),
  source text not null,
  message text not null,
  stack text,
  page_url text,
  page_key text,
  user_id uuid references public.profiles(id) on delete set null,
  organization_id uuid references public.organizations(id) on delete set null,
  branch_id uuid references public.branches(id) on delete set null,
  user_agent text,
  context jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists error_logs_occurred_at_idx on public.error_logs (occurred_at desc);
create index if not exists error_logs_source_idx on public.error_logs (source, occurred_at desc);

alter table public.error_logs enable row level security;
grant select, insert, delete on public.error_logs to authenticated;

drop policy if exists error_logs_insert on public.error_logs;
create policy error_logs_insert on public.error_logs
  for insert to authenticated
  with check (user_id is null or user_id = (select auth.uid()));

drop policy if exists error_logs_select on public.error_logs;
create policy error_logs_select on public.error_logs
  for select to authenticated
  using (private.has_any_permission(array['settings.view', 'settings.manage']));

drop policy if exists error_logs_delete on public.error_logs;
create policy error_logs_delete on public.error_logs
  for delete to authenticated
  using (private.has_permission('settings.manage'));

comment on table public.error_logs is
  'Client application errors reported by the ERP error logger; reviewed daily from Settings and cleared after fixes.';

do $$
begin
  alter publication supabase_realtime add table public.error_logs;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
