-- Fix balance-sheet current-period profit: expenses/COS must reduce net income.
-- Previous logic summed (credit-debit) for revenue and (debit-credit) for
-- expense/cost_of_sales, i.e. added expenses to income instead of subtracting.
create index if not exists journals_branch_status_date_idx
  on public.journals(branch_id, status, journal_date);
create index if not exists journal_lines_account_journal_idx
  on public.journal_lines(account_id, journal_id);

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
      and j.journal_date <= p_end_date;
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

comment on function public.accounting_financial_statement(uuid,date,date,text) is
'Returns branch-scoped trial balance, income statement or balance sheet in the organization base currency. Balance sheet includes current-period profit/loss as an equity bridge.';
