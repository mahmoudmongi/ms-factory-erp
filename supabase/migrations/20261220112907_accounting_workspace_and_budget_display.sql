-- Summary contracts for accounting workspaces and budget comparisons.
create or replace function public.accounting_workspace_display(
  p_branch_id uuid,p_start_date date,p_end_date date,p_statement_type text
)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with source as materialized (
    select * from public.accounting_financial_statement(p_branch_id,p_start_date,p_end_date,p_statement_type)
  ), amounts as (
    select s.*,case when p_statement_type='income_statement' then
      case when s.account_type='revenue' then coalesce(s.period_credit,0)-coalesce(s.period_debit,0)
        else coalesce(s.period_debit,0)-coalesce(s.period_credit,0) end
      when p_statement_type='balance_sheet' then
        case when s.is_synthetic then coalesce(s.closing_credit,0)-coalesce(s.closing_debit,0)
          when s.account_type='asset' then coalesce(s.period_debit,0)-coalesce(s.period_credit,0)
          else coalesce(s.period_credit,0)-coalesce(s.period_debit,0) end
      else coalesce(s.closing_debit,0)-coalesce(s.closing_credit,0) end as display_amount
    from source s
  ), sections as (
    select account_type,coalesce(sum(display_amount),0) as total,
      coalesce(sum(display_amount) filter(where abs(display_amount)>0.004),0) as visible
    from amounts group by account_type
  ), totals as (
    select coalesce(sum(opening_debit),0) as od,coalesce(sum(opening_credit),0) as oc,
      coalesce(sum(period_debit),0) as pd,coalesce(sum(period_credit),0) as pc,
      coalesce(sum(closing_debit),0) as cd,coalesce(sum(closing_credit),0) as cc
    from amounts
  )
  select coalesce((select jsonb_agg(to_jsonb(a)||jsonb_build_object('has_display_balance',abs(a.display_amount)>0.004)
    order by a.account_code) from amounts a),'[]'::jsonb),
    jsonb_build_object('openingDebit',t.od,'openingCredit',t.oc,'periodDebit',t.pd,'periodCredit',t.pc,
      'closingDebit',t.cd,'closingCredit',t.cc,
      'sections',coalesce((select jsonb_object_agg(s.account_type,jsonb_build_object('all',s.total,'visible',s.visible))
        from sections s where s.account_type is not null),'{}'::jsonb),
      'net',coalesce((select sum(case when s.account_type='revenue' then s.total else -s.total end)
        from sections s where s.account_type in ('revenue','cost_of_sales','expense')),0),
      'visible_net',coalesce((select sum(case when s.account_type='revenue' then s.visible else -s.visible end)
        from sections s where s.account_type in ('revenue','cost_of_sales','expense')),0))
  from totals t;
$$;

create or replace function public.accounting_cost_center_display(p_branch_id uuid,p_start_date date,p_end_date date)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with source as materialized (
    select * from public.accounting_cost_center_statement(p_branch_id,p_start_date,p_end_date)
  ), totals as (
    select coalesce(sum(revenue_credit),0) as revenue,coalesce(sum(operating_cost_debit),0) as costs,
      coalesce(sum(net_result),0) as net,coalesce(sum(total_debit),0) as debit,coalesce(sum(total_credit),0) as credit from source
  )
  select coalesce((select jsonb_agg(to_jsonb(s)) from source s),'[]'::jsonb),to_jsonb(t) from totals t;
$$;

create or replace function public.financial_budget_display(p_budget_id uuid)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with source as materialized (select * from public.financial_budget_vs_actual(p_budget_id)),
  totals as (select coalesce(sum(budget_amount),0) as budget,coalesce(sum(actual_amount),0) as actual from source)
  select coalesce((select jsonb_agg(to_jsonb(s) order by s.month_start,s.account_code) from source s),'[]'::jsonb),
    jsonb_build_object('budget',t.budget,'actual',t.actual,'variance',t.actual-t.budget) from totals t;
$$;
