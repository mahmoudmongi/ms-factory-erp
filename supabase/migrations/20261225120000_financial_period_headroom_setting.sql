-- Owner decision 2026-12-25: the financial-period headroom has to be editable from
-- Settings at any time instead of being a hard-coded 90 days.
-- organizations.financial_period_headroom_days drives the rolling renewal, every change is
-- audited, and the open period is refreshed immediately so the new value applies at once.
begin;

alter table public.organizations
  add column if not exists financial_period_headroom_days integer not null default 90;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.organizations'::regclass
       and conname = 'organizations_headroom_days_range'
  ) then
    alter table public.organizations
      add constraint organizations_headroom_days_range
      check (financial_period_headroom_days between 0 and 1825);
  end if;
end $$;

comment on column public.organizations.financial_period_headroom_days is
  'Rolling headroom (days) kept on the open financial period so documents dated ahead still post. 0 keeps the period ending today.';

-- 1) Renewal reads the organization setting (default 90), still capped by the next open period.
create or replace function private.renew_open_financial_periods()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_count integer;
begin
  update public.financial_periods fp
     set end_date = t.target
    from (
      select fp2.id,
             greatest(fp2.start_date,
               least(v_today + coalesce(o.financial_period_headroom_days, 90),
                 coalesce((
                   select min(nx.start_date) - 1
                     from public.financial_periods nx
                    where nx.organization_id = fp2.organization_id
                      and nx.status = 'open'
                      and nx.start_date > fp2.start_date
                 ), v_today + coalesce(o.financial_period_headroom_days, 90)))) as target
        from public.financial_periods fp2
        join public.organizations o on o.id = fp2.organization_id
       where fp2.status = 'open'
    ) t
   where fp.id = t.id
     and fp.end_date is distinct from t.target;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

revoke all on function private.renew_open_financial_periods() from public, anon, authenticated;

-- 2) Watchdog compares each organization against its own headroom.
create or replace function private.ensure_financial_period_health()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_renewed integer;
  v_open integer;
  v_late integer;
  v_missing integer;
  v_missing_orgs jsonb;
  v_late_orgs jsonb;
  v_message text;
begin
  v_renewed := private.renew_open_financial_periods();

  select count(*) into v_open from public.financial_periods where status = 'open';

  select coalesce(jsonb_agg(t.organization_id), '[]'::jsonb), count(*)::int
    into v_late_orgs, v_late
    from (select distinct fp.organization_id
            from public.financial_periods fp
            join public.organizations o on o.id = fp.organization_id
           where fp.status = 'open'
             and fp.end_date < v_today + coalesce(o.financial_period_headroom_days, 90)) t;

  select coalesce(jsonb_agg(t.id), '[]'::jsonb), count(*)::int
    into v_missing_orgs, v_missing
    from (select o.id
            from public.organizations o
           where exists (select 1 from public.journals j where j.organization_id = o.id)
             and not exists (select 1 from public.financial_periods p
                              where p.organization_id = o.id and p.status = 'open')) t;

  if v_missing > 0 then
    v_message := 'No open financial period for an organization that already has journals; every posting will be rejected until one is opened.';
    insert into public.error_logs(level, source, message, context)
    select 'error', 'financial_period_watchdog', v_message,
           jsonb_build_object('organizations_without_open_period', v_missing,
                              'organization_ids', v_missing_orgs, 'checked_at', now(),
                              'explanation_ar', 'لا توجد فترة مالية مفتوحة لهذه المنشأة، وكل الترحيلات ستُرفض حتى تُفتح فترة من شاشة الفترات المالية.')
     where not exists (select 1 from public.error_logs e
                        where e.source = 'financial_period_watchdog'
                          and e.message = v_message
                          and e.occurred_at > now() - interval '24 hours');
  end if;

  if v_late > 0 then
    v_message := 'An open financial period does not reach today with the configured headroom; financial-period renewal is not working.';
    insert into public.error_logs(level, source, message, context)
    select 'error', 'financial_period_watchdog', v_message,
           jsonb_build_object('periods_below_target', v_late, 'organization_ids', v_late_orgs,
                              'checked_at', now(),
                              'explanation_ar', 'الفترة المالية المفتوحة لا تغطي اليوم باحتياطي الأيام المضبوط في الإعدادات؛ تجديد الفترة توقف ويحتاج مراجعة من شاشة الفترات المالية.')
     where not exists (select 1 from public.error_logs e
                        where e.source = 'financial_period_watchdog'
                          and e.message = v_message
                          and e.occurred_at > now() - interval '24 hours');
  end if;

  return jsonb_build_object(
    'checked_at', now(),
    'renewed', v_renewed,
    'open_periods', v_open,
    'periods_below_target', v_late,
    'organizations_without_open_period', v_missing,
    'organization_ids', v_late_orgs || v_missing_orgs
  );
end;
$function$;

revoke all on function private.ensure_financial_period_health() from public, anon, authenticated;

-- 3) Any change to the headroom is audited and applied to the open period right away.
create or replace function private.apply_period_headroom_change()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.financial_period_headroom_days is distinct from old.financial_period_headroom_days then
    insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, before_data, after_data)
    values (new.id, auth.uid(), 'organization.financial_period_headroom_changed', 'organizations', new.id,
            jsonb_build_object('financial_period_headroom_days', old.financial_period_headroom_days),
            jsonb_build_object('financial_period_headroom_days', new.financial_period_headroom_days));
    perform private.renew_open_financial_periods();
  end if;
  return new;
end;
$function$;

revoke all on function private.apply_period_headroom_change() from public, anon, authenticated;

drop trigger if exists organizations_apply_period_headroom on public.organizations;
create trigger organizations_apply_period_headroom
  after update of financial_period_headroom_days on public.organizations
  for each row execute function private.apply_period_headroom_change();

commit;
