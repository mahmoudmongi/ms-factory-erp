-- Owner decision 2026-12-25: the single open period must stay open until it is closed
-- by hand, and must accept documents dated ahead of today. It therefore keeps a rolling
-- 90-day headroom, is renewed once a day, is repaired by a 30-minute watchdog if the
-- daily run is missed, and alerts through error_logs when it cannot keep the headroom.
begin;

-- 1) Rolling renewal: end_date follows least(today + 90, next open period start - 1).
create or replace function private.renew_open_financial_periods()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_target date := (now() at time zone 'Africa/Cairo')::date + 90;
  v_count integer;
begin
  update public.financial_periods fp
     set end_date = t.target
    from (
      select fp2.id,
             greatest(fp2.start_date,
               least(v_target, coalesce((
                 select min(nx.start_date) - 1
                   from public.financial_periods nx
                  where nx.organization_id = fp2.organization_id
                    and nx.status = 'open'
                    and nx.start_date > fp2.start_date
               ), v_target))) as target
        from public.financial_periods fp2
       where fp2.status = 'open'
    ) t
   where fp.id = t.id
     and fp.end_date is distinct from t.target;
  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

revoke all on function private.renew_open_financial_periods() from public, anon, authenticated;

-- 2) Watchdog: self-heal a missed renewal and raise a visible alert when posting is at risk.
create or replace function private.ensure_financial_period_health()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_target date := (now() at time zone 'Africa/Cairo')::date + 90;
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
           where fp.status = 'open' and fp.end_date < v_target) t;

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
    v_message := 'An open financial period does not reach today with the required 90-day headroom; financial-period renewal is not working.';
    insert into public.error_logs(level, source, message, context)
    select 'error', 'financial_period_watchdog', v_message,
           jsonb_build_object('periods_below_target', v_late, 'organization_ids', v_late_orgs,
                              'target_end_date', v_target, 'checked_at', now(),
                              'explanation_ar', 'الفترة المالية المفتوحة لا تغطي اليوم باحتياطي 90 يومًا؛ تجديد الفترة توقف ويحتاج مراجعة من شاشة الفترات المالية.')
     where not exists (select 1 from public.error_logs e
                        where e.source = 'financial_period_watchdog'
                          and e.message = v_message
                          and e.occurred_at > now() - interval '24 hours');
  end if;

  return jsonb_build_object(
    'checked_at', now(),
    'target_end_date', v_target,
    'renewed', v_renewed,
    'open_periods', v_open,
    'periods_below_target', v_late,
    'organizations_without_open_period', v_missing
  );
end;
$function$;

revoke all on function private.ensure_financial_period_health() from public, anon, authenticated;

-- 3) Closing stops the headroom: a closed period must not claim future days, so closing
--    journals stay dated today and the "close with closing entries" path keeps working.
create or replace function private.close_financial_period_impl(p_period_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare v_period public.financial_periods%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_period from public.financial_periods where id=p_period_id for update;
 if not found then raise exception 'Financial period not found' using errcode='P0002'; end if;
 if not private.has_org_permission(array['settings.manage'],v_period.organization_id) then
  raise exception 'You do not have permission to close financial periods' using errcode='42501'; end if;
 if v_period.status<>'open' then raise exception 'Only open periods can be closed' using errcode='22023'; end if;
 if v_period.end_date > current_date then
  update public.financial_periods set end_date=current_date where id=p_period_id;
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_period.organization_id,auth.uid(),'financial_period.end_date_trimmed','financial_periods',p_period_id,
   jsonb_build_object('end_date',v_period.end_date),jsonb_build_object('end_date',current_date,'reason','manual close'));
  v_period.end_date:=current_date;
 end if;
 if exists(select 1 from public.journals j where j.organization_id=v_period.organization_id
  and j.journal_date between v_period.start_date and v_period.end_date and j.status='draft') then
  raise exception 'Period contains draft journals; post or resolve them before closing' using errcode='23514'; end if;
 update public.financial_periods set status='closed',closed_by=auth.uid(),closed_at=now() where id=p_period_id;
 insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
 values(v_period.organization_id,auth.uid(),'financial_period.closed','financial_periods',p_period_id,
 jsonb_build_object('status','open'),jsonb_build_object('status','closed'));
end $function$;

create or replace function private.close_financial_period_with_closing_impl(p_period_id uuid, p_confirmation text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'pg_temp'
AS $function$
declare
  v_period public.financial_periods%rowtype;
  v_branch record;
  v_line record;
  v_total_net_debit numeric;
  v_journal_id uuid;
  v_first_journal_id uuid := null;
  v_retained_id uuid;
  v_base_currency text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_confirmation is distinct from 'CLOSE_PERIOD' then
    raise exception 'Closing requires explicit confirmation (CLOSE_PERIOD)' using errcode='22023';
  end if;
  select * into v_period from public.financial_periods where id=p_period_id for update;
  if not found then raise exception 'Financial period not found' using errcode='P0002'; end if;
  if not private.has_org_permission(array['settings.manage'],v_period.organization_id) then
    raise exception 'You do not have permission to close financial periods' using errcode='42501';
  end if;
  if v_period.status<>'open' then raise exception 'Only open periods can be closed' using errcode='22023'; end if;
  if v_period.end_date > current_date then
    update public.financial_periods set end_date=current_date where id=p_period_id;
    insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
    values(v_period.organization_id,auth.uid(),'financial_period.end_date_trimmed','financial_periods',p_period_id,
     jsonb_build_object('end_date',v_period.end_date),jsonb_build_object('end_date',current_date,'reason','manual close with closing entries'));
    v_period.end_date:=current_date;
  end if;
  if exists(select 1 from public.journals j where j.organization_id=v_period.organization_id
    and j.journal_date between v_period.start_date and v_period.end_date and j.status='draft') then
    raise exception 'Period contains draft journals; post or resolve them before closing' using errcode='23514';
  end if;
  if exists(select 1 from public.journals j where j.closing_period_id=v_period.id) then
    raise exception 'This period already has closing entries' using errcode='23505';
  end if;

  select base_currency into v_base_currency from public.organizations where id=v_period.organization_id;
  select id into v_retained_id from public.chart_of_accounts
  where organization_id=v_period.organization_id and account_code='3200' and is_active and allow_posting;
  if v_retained_id is null then
    raise exception 'Retained Earnings account 3200 is not configured' using errcode='23514';
  end if;

  for v_branch in
    select b.id as branch_id, b.code as branch_code
    from public.branches b
    where b.organization_id=v_period.organization_id
    order by b.code
  loop
    select coalesce(sum(s.net_debit),0) into v_total_net_debit
    from (
      select sum(jl.debit-jl.credit) as net_debit
      from public.chart_of_accounts a
      join public.journal_lines jl on jl.account_id=a.id
      join public.journals j on j.id=jl.journal_id
      where a.organization_id=v_period.organization_id
        and a.account_type in ('revenue','expense','cost_of_sales')
        and j.branch_id=v_branch.branch_id and j.status='posted' and j.posted_at is not null
        and j.journal_date between v_period.start_date and v_period.end_date
        and not coalesce(j.is_closing_entry,false)
      group by a.id
      having sum(jl.debit-jl.credit)<>0
    ) s;

    if exists(
      select 1 from public.chart_of_accounts a
      join public.journal_lines jl on jl.account_id=a.id
      join public.journals j on j.id=jl.journal_id
      where a.organization_id=v_period.organization_id
        and a.account_type in ('revenue','expense','cost_of_sales')
        and j.branch_id=v_branch.branch_id and j.status='posted' and j.posted_at is not null
        and j.journal_date between v_period.start_date and v_period.end_date
        and not coalesce(j.is_closing_entry,false)
      group by a.id having sum(jl.debit-jl.credit)<>0
    ) then
      insert into public.journals(
        organization_id,branch_id,journal_number,journal_date,description,status,created_by,
        posted_at,is_closing_entry,closing_period_id
      ) values (
        v_period.organization_id,v_branch.branch_id,
        'CL-'||v_period.period_code||'-'||v_branch.branch_code,
        v_period.end_date,
        'Closing entries / '||v_period.period_code,
        'posted',auth.uid(),now(),true,v_period.id
      ) returning id into v_journal_id;
      if v_first_journal_id is null then v_first_journal_id:=v_journal_id; end if;

      for v_line in
        select a.id as account_id, a.account_code, sum(jl.debit-jl.credit) as net_debit
        from public.chart_of_accounts a
        join public.journal_lines jl on jl.account_id=a.id
        join public.journals j on j.id=jl.journal_id
        where a.organization_id=v_period.organization_id
          and a.account_type in ('revenue','expense','cost_of_sales')
          and j.branch_id=v_branch.branch_id and j.status='posted' and j.posted_at is not null
          and j.journal_date between v_period.start_date and v_period.end_date
          and not coalesce(j.is_closing_entry,false)
        group by a.id, a.account_code
        having sum(jl.debit-jl.credit)<>0
        order by a.account_code
      loop
        insert into public.journal_lines(
          journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate
        ) values (
          v_journal_id,v_line.account_code,v_line.account_id,
          'Closing '||v_period.period_code,
          case when v_line.net_debit<0 then abs(v_line.net_debit) else 0 end,
          case when v_line.net_debit<0 then 0 else abs(v_line.net_debit) end,
          v_base_currency,1
        );
      end loop;

      if v_total_net_debit<0 then
        insert into public.journal_lines(
          journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate
        ) values (v_journal_id,'3200',v_retained_id,'Net profit to retained earnings',0,abs(v_total_net_debit),v_base_currency,1);
      elsif v_total_net_debit>0 then
        insert into public.journal_lines(
          journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate
        ) values (v_journal_id,'3200',v_retained_id,'Net loss to retained earnings',v_total_net_debit,0,v_base_currency,1);
      end if;
    end if;
  end loop;

  update public.financial_periods
     set status='closed', closed_by=auth.uid(), closed_at=now(), closing_journal_id=v_first_journal_id
   where id=p_period_id;

  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_period.organization_id,auth.uid(),'financial_period.closed_with_closing','financial_periods',p_period_id,
    jsonb_build_object('status','open'),
    jsonb_build_object('status','closed','closing_journal_id',v_first_journal_id,'period_code',v_period.period_code));
  return v_first_journal_id;
end;
$function$;

-- 4) Schedule: one renewal a day (05:00 Cairo == 03:00 UTC in winter; pg_cron runs in UTC)
--    plus a 30-minute watchdog that repairs a missed run and records the alert.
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
    '0 3 * * *',
    'select private.renew_open_financial_periods();'
  );

  select jobid into v_job from cron.job where jobname = 'financial-period-health-watchdog';
  if v_job is not null then
    perform cron.unschedule(v_job);
  end if;
  perform cron.schedule(
    'financial-period-health-watchdog',
    '*/30 * * * *',
    'select private.ensure_financial_period_health();'
  );
exception when others then
  raise notice 'pg_cron scheduling skipped: %', sqlerrm;
end $$;

commit;
