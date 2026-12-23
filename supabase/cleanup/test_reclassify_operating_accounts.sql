-- Test-only: align P&L classification with Manager.
-- 7200 subcontract manufacturing is an operating expense, not COGS.
-- 4910 purchase discounts is a contra-expense, not revenue.
begin;

update public.chart_of_accounts set account_type='expense'
where account_code in ('4910','7200');

create or replace function public.dashboard_financial_performance(
  p_branch_id uuid,p_from_date date,p_to_date date
)
returns table(revenue numeric,costs numeric,expenses numeric,net numeric,cash_in numeric,cash_out numeric,expense_rows jsonb)
language sql stable security invoker set search_path=''
as $$
  with accounts as materialized (
    select * from public.dashboard_journal_account_totals(p_branch_id,p_from_date,p_to_date)
  ), cash_ids as (
    select c.gl_account_id id from public.cash_boxes c
      where c.branch_id=p_branch_id and c.is_active and c.gl_account_id is not null
    union
    select b.gl_account_id from public.bank_accounts b
      where b.branch_id=p_branch_id and b.is_active and b.wallet_account_id is null and b.gl_account_id is not null
    union
    select w.gl_account_id from public.wallet_accounts w
      where w.branch_id=p_branch_id and w.is_active and w.gl_account_id is not null
  ), totals as (
    select
      coalesce(sum(a.period_credit-a.period_debit) filter(where a.account_type='revenue'),0) rev,
      coalesce(sum(a.period_debit-a.period_credit) filter(where a.account_type='cost_of_sales'),0) cost,
      coalesce(sum(a.period_debit-a.period_credit) filter(where a.account_type='expense'),0) exp,
      coalesce(sum(a.period_debit) filter(where a.account_id in (select id from cash_ids)),0) cin,
      coalesce(sum(a.period_credit) filter(where a.account_id in (select id from cash_ids)),0) cout
    from accounts a
  ), ranked as (
    select a.account_name_ar,a.account_name_en,a.period_debit-a.period_credit amount,
      row_number() over(order by a.period_debit-a.period_credit desc,a.account_code) rn
    from accounts a where a.account_type='expense' and a.period_debit-a.period_credit<>0
  ), expense_list as (
    select r.rn,r.account_name_ar name_ar,r.account_name_en name_en,r.amount from ranked r where r.rn<=5
    union all
    select 6,'أخرى','Other',sum(r.amount) from ranked r where r.rn>5 having count(*)>0
  )
  select t.rev,t.cost,t.exp,t.rev-t.cost-t.exp,t.cin,t.cout,
    coalesce((select jsonb_agg(jsonb_build_object('name_ar',e.name_ar,'name_en',e.name_en,'value',e.amount) order by e.rn)
      from expense_list e),'[]'::jsonb)
  from totals t;
$$;

commit;
