-- FIX (accounting audit ACC-H04): add real period/year closing ENTRIES.
-- Management decision (2026-12-13): build the capability now, but do not run
-- it on live data until 31/12/2026. close_financial_period_with_closing():
--   * requires settings.manage, an explicit confirmation token, an open
--     period with no draft journals, and a period end not in the future;
--   * posts, per branch, ONE closing journal dated period end_date
--     (journals.is_closing_entry = true, closing_period_id set, unique per
--     branch+period) zeroing every revenue/expense/cost-of-sales balance of
--     the period against 3200 Retained Earnings;
--   * then closes the period (same guards as the plain close RPC, which is
--     unchanged for operational monthly closes without result transfer).
-- accounting_financial_statement is adjusted so closing journals do not
-- distort the income statement of the closed period and do not double-count
-- profit in the balance sheet: the synthetic 3999 line is reduced by amounts
-- already transferred to 3200 through closing entries.

alter table public.financial_periods
  add column if not exists closing_journal_id uuid references public.journals(id);

create or replace function private.close_financial_period_with_closing_impl(
  p_period_id uuid, p_confirmation text
) returns uuid
language plpgsql
security definer
set search_path = 'public', 'private', 'pg_temp'
as $function$
declare
  v_period public.financial_periods%rowtype;
  v_branch record;
  v_line record;
  v_total_net_debit numeric;
  v_journal_id uuid;
  v_first_journal_id uuid := null;
  v_retained_id uuid;
  v_base_currency text;
  v_debit_total numeric;
  v_is_debit boolean;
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
    raise exception 'Cannot close a period that ends in the future' using errcode='23514';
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
    -- Result balances of this branch inside the period (posted only).
    select coalesce(sum(net_debit),0) into v_total_net_debit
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
    if v_total_net_debit is null then v_total_net_debit:=0; end if;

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
        v_is_debit:=v_line.net_debit<0;  -- credit-balance result (revenue/profit side) -> debit to close
        insert into public.journal_lines(
          journal_id,account_code,account_id,description,debit,credit,currency_code,exchange_rate
        ) values (
          v_journal_id,v_line.account_code,v_line.account_id,
          'Closing '||v_period.period_code,
          case when v_is_debit then abs(v_line.net_debit) else 0 end,
          case when v_is_debit then 0 else abs(v_line.net_debit) end,
          v_base_currency,1
        );
      end loop;

      -- Net result to Retained Earnings: profit (net credit) -> Cr 3200.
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

create or replace function public.close_financial_period_with_closing(p_period_id uuid, p_confirmation text)
returns uuid language sql set search_path='public','private','pg_temp' as $$
  select private.close_financial_period_with_closing_impl($1,$2);
$$;

revoke all on function private.close_financial_period_with_closing_impl(uuid,text) from public,anon;
revoke all on function public.close_financial_period_with_closing(uuid,text) from public,anon;
grant execute on function private.close_financial_period_with_closing_impl(uuid,text) to authenticated;
grant execute on function public.close_financial_period_with_closing(uuid,text) to authenticated;

-- ---------------------------------------------------------------------------
-- Financial statement with closing-entry awareness. Body copied from
-- 20261211230000 with two marked changes:
--   (1) income_statement excludes closing journals, so a closed period still
--       shows its revenue/expense result instead of being zeroed by its own
--       closing entry;
--   (2) the balance-sheet synthetic current-profit line (3999) is computed
--       from result balances EXCLUDING closing entries, minus what closing
--       entries already transferred to 3200 -- no double counting.
-- ---------------------------------------------------------------------------
create or replace function public.accounting_financial_statement(
  p_branch_id uuid,
  p_start_date date,
  p_end_date date,
  p_statement_type text
)
returns table(
  account_id uuid,
  account_code text,
  account_name_ar text,
  account_name_en text,
  account_type text,
  normal_balance text,
  opening_debit numeric,
  opening_credit numeric,
  period_debit numeric,
  period_credit numeric,
  closing_debit numeric,
  closing_credit numeric,
  base_currency text,
  is_synthetic boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_organization_id uuid;
  v_base_currency text;
  v_net_income numeric := 0;
  v_closed_to_retained numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_branch_id is null or p_start_date is null or p_end_date is null
     or p_end_date < p_start_date then
    raise exception 'A valid branch and date range are required' using errcode = '22023';
  end if;
  if p_statement_type not in ('trial_balance', 'income_statement', 'balance_sheet') then
    raise exception 'Unsupported financial statement type' using errcode = '22023';
  end if;

  select b.organization_id, o.base_currency
  into v_organization_id, v_base_currency
  from public.branches b
  join public.organizations o on o.id = b.organization_id
  where b.id = p_branch_id;
  if v_organization_id is null then
    raise exception 'Branch not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('reports.view', p_branch_id)
     and not private.has_permission('accounting.view', p_branch_id) then
    raise exception 'Financial report permission required' using errcode = '42501';
  end if;

  if p_statement_type = 'balance_sheet' then
    select coalesce(sum(jl.credit - jl.debit), 0)
    into v_net_income
    from public.chart_of_accounts a
    join public.journal_lines jl on jl.account_id = a.id
    join public.journals j on j.id = jl.journal_id
    where a.organization_id = v_organization_id
      and a.account_type in ('revenue', 'expense', 'cost_of_sales')
      and j.branch_id = p_branch_id
      and j.status = 'posted'
      and not coalesce(j.is_closing_entry,false)
      and j.journal_date <= p_end_date;
    -- Amount already transferred to Retained Earnings by closing entries.
    select coalesce(sum(jl.credit - jl.debit), 0)
    into v_closed_to_retained
    from public.chart_of_accounts a
    join public.journal_lines jl on jl.account_id = a.id
    join public.journals j on j.id = jl.journal_id
    where a.organization_id = v_organization_id
      and a.account_code = '3200'
      and j.branch_id = p_branch_id
      and j.status = 'posted'
      and coalesce(j.is_closing_entry,false)
      and j.journal_date <= p_end_date;
    v_net_income := v_net_income - v_closed_to_retained;
  end if;

  return query
  with account_totals as (
    select
      a.id,
      a.account_code,
      a.name_ar,
      a.name_en,
      a.account_type,
      a.normal_balance,
      coalesce(sum(case when j.journal_date < p_start_date then jl.debit else 0 end), 0) as opening_debit,
      coalesce(sum(case when j.journal_date < p_start_date then jl.credit else 0 end), 0) as opening_credit,
      coalesce(sum(case when j.journal_date between p_start_date and p_end_date then jl.debit else 0 end), 0) as period_debit,
      coalesce(sum(case when j.journal_date between p_start_date and p_end_date then jl.credit else 0 end), 0) as period_credit,
      coalesce(sum(case when j.id is not null then jl.debit else 0 end), 0) as through_debit,
      coalesce(sum(case when j.id is not null then jl.credit else 0 end), 0) as through_credit
    from public.chart_of_accounts a
    left join public.journal_lines jl on jl.account_id = a.id
    left join public.journals j
      on j.id = jl.journal_id
     and j.branch_id = p_branch_id
     and j.status = 'posted'
     and j.journal_date <= p_end_date
     and (p_statement_type <> 'income_statement' or not coalesce(j.is_closing_entry,false))
    where a.organization_id = v_organization_id
    group by a.id, a.account_code, a.name_ar, a.name_en, a.account_type, a.normal_balance
  ),
  selected_accounts as (
    select
      t.id,
      t.account_code,
      t.name_ar,
      t.name_en,
      t.account_type,
      t.normal_balance,
      case when p_statement_type = 'trial_balance' then t.opening_debit else 0 end as opening_debit,
      case when p_statement_type = 'trial_balance' then t.opening_credit else 0 end as opening_credit,
      case when p_statement_type = 'balance_sheet' then t.through_debit else t.period_debit end as period_debit,
      case when p_statement_type = 'balance_sheet' then t.through_credit else t.period_credit end as period_credit
    from account_totals t
    where (
      p_statement_type = 'trial_balance'
      and (t.through_debit <> 0 or t.through_credit <> 0)
        or p_statement_type = 'income_statement'
      and t.account_type in ('revenue', 'expense', 'cost_of_sales')
      and (t.period_debit <> 0 or t.period_credit <> 0)
        or p_statement_type = 'balance_sheet'
      and t.account_type in ('asset', 'liability', 'equity')
      and (t.through_debit <> 0 or t.through_credit <> 0)
    )
  )
  select
    s.id,
    s.account_code,
    s.name_ar,
    s.name_en,
    s.account_type,
    s.normal_balance,
    s.opening_debit,
    s.opening_credit,
    s.period_debit,
    s.period_credit,
    greatest(s.opening_debit + s.period_debit - s.opening_credit - s.period_credit, 0),
    greatest(s.opening_credit + s.period_credit - s.opening_debit - s.period_debit, 0),
    v_base_currency,
    false
  from selected_accounts s

  union all

  select
    null::uuid,
    '3999'::text,
    'صافي ربح/خسارة الفترة الحالية'::text,
    'Current Period Profit / Loss'::text,
    'equity'::text,
    'credit'::text,
    0::numeric,
    0::numeric,
    0::numeric,
    0::numeric,
    greatest(-v_net_income, 0),
    greatest(v_net_income, 0),
    v_base_currency,
    true
  where p_statement_type = 'balance_sheet'
    and v_net_income <> 0
  order by account_code;
end;
$function$;

revoke all on function public.accounting_financial_statement(uuid,date,date,text) from public, anon;
grant execute on function public.accounting_financial_statement(uuid,date,date,text) to authenticated;
