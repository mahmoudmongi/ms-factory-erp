-- Prepare financial statement rows and summary indicators in PostgreSQL.
create or replace function public.accounting_statement_display(
  p_branch_id uuid,p_start_date date,p_end_date date,p_statement_type text
)
returns table(rows jsonb,metrics jsonb)
language sql stable security invoker set search_path = ''
as $$
  with source as materialized (
    select * from public.accounting_financial_statement(p_branch_id,p_start_date,p_end_date,p_statement_type)
  ), prepared as (
    select s.*,case when p_statement_type='trial_balance' then coalesce(s.closing_debit,0)-coalesce(s.closing_credit,0)
      when p_statement_type='income_statement' then
        case when s.account_type='revenue' then coalesce(s.period_credit,0)-coalesce(s.period_debit,0)
          else coalesce(s.period_debit,0)-coalesce(s.period_credit,0) end
      when s.is_synthetic then coalesce(s.closing_credit,0)-coalesce(s.closing_debit,0)
      when s.account_type='asset' then coalesce(s.period_debit,0)-coalesce(s.period_credit,0)
      else coalesce(s.period_credit,0)-coalesce(s.period_debit,0) end as amount,
      case when s.is_synthetic then 'equity' else s.account_type::text end as category
    from source s
  ), totals as (
    select count(*) filter(where p_statement_type='trial_balance' or abs(p.amount)>0.005) as n,
      coalesce(sum(p.closing_debit),0) as debit,coalesce(sum(p.closing_credit),0) as credit,
      coalesce(sum(p.amount) filter(where p.category='asset'),0) as assets,
      coalesce(sum(p.amount) filter(where p.category='liability'),0) as liabilities,
      coalesce(sum(p.amount) filter(where p.category not in ('asset','liability')),0) as equity,
      coalesce(sum(p.amount) filter(where p.category='revenue'),0) as revenue,
      coalesce(sum(p.amount) filter(where p.category<>'revenue'),0) as costs
    from prepared p
  ), display as (
    select to_jsonb(p)||jsonb_build_object('debit',case when p_statement_type='trial_balance' then coalesce(p.closing_debit,0) else greatest(p.amount,0) end,
      'credit',case when p_statement_type='trial_balance' then coalesce(p.closing_credit,0) else greatest(-p.amount,0) end,
      'balance',case when p_statement_type='trial_balance' then p.amount when p.category in ('liability','equity') then -p.amount else p.amount end) as item,
      p.account_code from prepared p where p_statement_type='trial_balance' or abs(p.amount)>0.005
  )
  select coalesce((select jsonb_agg(d.item order by d.account_code) from display d),'[]'::jsonb),
    case when p_statement_type='trial_balance' then jsonb_build_object('total',t.debit,'count',t.n,'average',0,'secondary',t.credit)
      when p_statement_type='income_statement' then jsonb_build_object('total',t.revenue,'count',t.n,'average',t.revenue-t.costs,'secondary',t.costs)
      else jsonb_build_object('total',t.assets,'count',t.n,'average',t.assets-t.liabilities-t.equity,
        'secondary',case when p_statement_type='balance_sheet' then t.liabilities+t.equity else t.liabilities end,
        'extra',t.equity) end
  from totals t;
$$;
