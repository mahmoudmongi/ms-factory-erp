-- Dashboard cash flow must use the same treasury population as the cash-flow
-- statement: cash boxes, banks and wallet-backed bank rows. The previous
-- definition excluded every bank account carrying wallet_account_id, so the
-- dashboard reported only 23,742.00 net cash while the cash-flow statement and
-- the treasury cards reported 257,555.00. It also counted inter-account
-- transfers as both inflow and outflow. Derive inflow/outflow from the
-- counterparty lines of journals that contain a cash account, so transfers
-- net to zero and wallets are included.

create or replace function public.dashboard_financial_performance(
  p_branch_id uuid,
  p_from_date date,
  p_to_date date
)
returns table(
  revenue numeric,
  costs numeric,
  expenses numeric,
  net numeric,
  cash_in numeric,
  cash_out numeric,
  expense_rows jsonb
)
language sql
stable
set search_path to ''
as $function$
  with accounts as materialized (
    select * from public.dashboard_journal_account_totals(p_branch_id,p_from_date,p_to_date)
  ), cash_accounts as (
    select c.gl_account_id as id
    from public.cash_boxes c
    where c.branch_id = p_branch_id and c.is_active and c.gl_account_id is not null
    union
    select b.gl_account_id
    from public.bank_accounts b
    where b.branch_id = p_branch_id and b.is_active and b.gl_account_id is not null
    union
    select w.gl_account_id
    from public.wallet_accounts w
    where w.branch_id = p_branch_id and w.is_active and w.gl_account_id is not null
  ), cash_journals as (
    select distinct j.id
    from public.journals j
    join public.journal_lines cl on cl.journal_id = j.id
    join cash_accounts ca on ca.id = cl.account_id
    where j.branch_id = p_branch_id
      and j.status = 'posted'
      and (p_from_date is null or j.journal_date >= p_from_date)
      and (p_to_date is null or j.journal_date <= p_to_date)
      and cl.debit <> cl.credit
  ), cash_flows as (
    select coalesce(sum(greatest(jl.credit - jl.debit, 0)), 0) as cash_in,
           coalesce(sum(greatest(jl.debit - jl.credit, 0)), 0) as cash_out
    from cash_journals cj
    join public.journals j on j.id = cj.id
    join public.journal_lines jl on jl.journal_id = j.id
    where not exists (
      select 1 from cash_accounts ca where ca.id = jl.account_id
    )
  ), totals as (
    select
      coalesce(sum(a.period_credit - a.period_debit) filter (where a.account_type = 'revenue'), 0) as rev,
      coalesce(sum(a.period_debit - a.period_credit) filter (where a.account_type = 'cost_of_sales'), 0) as cost,
      coalesce(sum(a.period_debit - a.period_credit) filter (where a.account_type = 'expense'), 0) as exp
    from accounts a
  ), ranked as (
    select a.account_name_ar, a.account_name_en, a.period_debit - a.period_credit as amount,
      row_number() over (order by a.period_debit - a.period_credit desc, a.account_code) as rn
    from accounts a
    where a.account_type = 'expense' and a.period_debit - a.period_credit <> 0
  ), expense_list as (
    select r.rn, r.account_name_ar as name_ar, r.account_name_en as name_en, r.amount
    from ranked r where r.rn <= 5
    union all
    select 6, 'أخرى', 'Other', sum(r.amount)
    from ranked r where r.rn > 5 having count(*) > 0
  )
  select t.rev, t.cost, t.exp, t.rev - t.cost - t.exp, f.cash_in, f.cash_out,
    coalesce((select jsonb_agg(jsonb_build_object('name_ar', e.name_ar, 'name_en', e.name_en, 'value', e.amount) order by e.rn)
      from expense_list e), '[]'::jsonb)
  from totals t cross join cash_flows f;
$function$;
