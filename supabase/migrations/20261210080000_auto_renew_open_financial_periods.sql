-- Keep every OPEN financial period covering "today" (Africa/Cairo) until the
-- user closes it. Business rule (2026-12-10): the single accounting period
-- starts 2025-01-01, its end_date is always the current date, and it renews
-- automatically — it only stops when closed (status <> 'open' is untouched).
--
-- A pg_cron job inside the database renews hourly. Environments without
-- pg_cron (e.g. the PGlite test replay) skip scheduling gracefully; the
-- function itself is harmless there.

create or replace function private.renew_open_financial_periods()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_count integer;
begin
  update public.financial_periods
     set end_date = v_today
   where status = 'open'
     and end_date < v_today;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.renew_open_financial_periods() from public, anon, authenticated;

do $$
begin
  create extension if not exists pg_cron;
exception when others then
  raise notice 'pg_cron unavailable in this environment; in-DB hourly renewal not scheduled';
end $$;

do $$
declare
  v_job bigint;
begin
  select jobid into v_job from cron.job where jobname = 'renew-open-financial-periods';
  if v_job is not null then
    perform cron.unschedule(v_job);
  end if;
  perform cron.schedule(
    'renew-open-financial-periods',
    '5 * * * *',
    'select private.renew_open_financial_periods();'
  );
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end $$;
