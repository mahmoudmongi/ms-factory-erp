-- One-off backfill for migrations that were applied with psql before the migrate
-- workflows recorded the ledger (2026-12-25). Each row is guarded by the objects
-- that migration creates, so it only lands where the schema really has them.
-- Safe to re-run: an existing version is never touched.
begin;

insert into supabase_migrations.schema_migrations (version, name)
select '20261224130000', 'party_address_auto_code'
where exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'parties' and column_name = 'address')
  and exists (select 1 from pg_trigger where tgname = 'parties_set_code')
  and not exists (select 1 from supabase_migrations.schema_migrations where version = '20261224130000');

insert into supabase_migrations.schema_migrations (version, name)
select '20261225110000', 'financial_periods_90_day_buffer_and_watchdog'
where exists (select 1 from cron.job where jobname = 'financial-period-health-watchdog')
  and not exists (select 1 from supabase_migrations.schema_migrations where version = '20261225110000');

insert into supabase_migrations.schema_migrations (version, name)
select '20261225120000', 'financial_period_headroom_setting'
where exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'organizations'
                and column_name = 'financial_period_headroom_days')
  and exists (select 1 from pg_trigger where tgname = 'organizations_apply_period_headroom')
  and not exists (select 1 from supabase_migrations.schema_migrations where version = '20261225120000');

insert into supabase_migrations.schema_migrations (version, name)
select '20261225230000', 'close_financial_period_cairo_today'
where exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'private' and p.proname = 'erp_today')
  and not exists (select 1 from supabase_migrations.schema_migrations where version = '20261225230000');

select version, name from supabase_migrations.schema_migrations
where version >= '20261224130000' order by version;

commit;
