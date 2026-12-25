-- Owner-approved fix (2026-12-25): closing a financial period trimmed end_date with
-- current_date, i.e. the UTC day, while every other date in the system is the Africa/Cairo
-- day. Between 22:00 and 24:00 UTC that trimmed the period to the previous Cairo day, so
-- closing entries dated "today" were rejected. Both close paths now use private.erp_today().
begin;

create or replace function private.erp_today()
returns date
language sql
stable
set search_path to ''
as $$ select (now() at time zone 'Africa/Cairo')::date $$;

revoke all on function private.erp_today() from public, anon;
grant execute on function private.erp_today() to authenticated, service_role;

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
 if v_period.end_date > private.erp_today() then
  update public.financial_periods set end_date=private.erp_today() where id=p_period_id;
  insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
  values(v_period.organization_id,auth.uid(),'financial_period.end_date_trimmed','financial_periods',p_period_id,
   jsonb_build_object('end_date',v_period.end_date),jsonb_build_object('end_date',private.erp_today(),'reason','manual close'));
  v_period.end_date:=private.erp_today();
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
  if v_period.end_date > private.erp_today() then
    update public.financial_periods set end_date=private.erp_today() where id=p_period_id;
    insert into public.audit_log(organization_id,actor_id,action,entity_type,entity_id,before_data,after_data)
    values(v_period.organization_id,auth.uid(),'financial_period.end_date_trimmed','financial_periods',p_period_id,
     jsonb_build_object('end_date',v_period.end_date),jsonb_build_object('end_date',private.erp_today(),'reason','manual close with closing entries'));
    v_period.end_date:=private.erp_today();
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

commit;
