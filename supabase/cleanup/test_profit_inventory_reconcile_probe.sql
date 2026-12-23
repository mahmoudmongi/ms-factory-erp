\pset pager off
\pset format aligned
\echo '=== P&L accounts ==='
select a.account_code,a.name_ar,a.account_type,
  round(sum(jl.debit),2) debit,round(sum(jl.credit),2) credit,
  round(sum(jl.debit-jl.credit),2) signed_balance,
  round(case when a.account_type in ('revenue','liability','equity') then sum(jl.credit-jl.debit) else sum(jl.debit-jl.credit) end,2) pnl_effect
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_type in ('revenue','expense','cost_of_sales')
group by a.account_code,a.name_ar,a.account_type
order by a.account_type,a.account_code;
\echo '=== P&L totals ==='
select round(sum(case when a.account_type='revenue' then jl.credit-jl.debit else 0 end),2) revenue,
  round(sum(case when a.account_type='cost_of_sales' then jl.debit-jl.credit else 0 end),2) cogs,
  round(sum(case when a.account_type='expense' then jl.debit-jl.credit else 0 end),2) expenses,
  round(sum(case when a.account_type='revenue' then jl.credit-jl.debit else -(jl.debit-jl.credit) end),2) net_profit
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_type in ('revenue','expense','cost_of_sales');
\echo '=== inventory GL accounts ==='
select a.account_code,a.name_ar,round(sum(jl.debit-jl.credit),2) balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_code in ('1300','1310','1320','1330')
group by a.account_code,a.name_ar order by a.account_code;
\echo '=== FIFO layers value ==='
select round(sum(quantity_remaining*unit_cost),2) layer_value,round(sum(quantity_remaining),2) layer_qty
from public.stock_cost_layers where quantity_remaining>0;
\echo '=== stock movements qty ==='
select round(sum(quantity_in-quantity_out),2) qty from public.stock_movements;
