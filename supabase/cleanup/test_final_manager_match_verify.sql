\pset pager off
\pset format aligned
select round(sum(case when a.account_type='revenue' then jl.credit-jl.debit else 0 end),2) revenue,
  round(sum(case when a.account_type='cost_of_sales' then jl.debit-jl.credit else 0 end),2) cogs,
  round(sum(case when a.account_type='expense' then jl.debit-jl.credit else 0 end),2) expenses,
  round(sum(case when a.account_type='revenue' then jl.credit-jl.debit else -(jl.debit-jl.credit) end),2) net_profit
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_type in ('revenue','expense','cost_of_sales');
select a.account_code,a.name_ar,round(sum(jl.debit-jl.credit),2) balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_code in ('1300','1310','1320','1330') group by a.account_code,a.name_ar order by a.account_code;
select round(sum(quantity_remaining*unit_cost),2) layers_value,round(sum(quantity_remaining),2) layers_qty from public.stock_cost_layers;
select job_number,created_at::date from public.subcontract_jobs where job_number in ('MGR-PO-25','MGR-PO-26','MGR-PO-27','MGR-PO-28','MGR-PO-29') order by job_number;
select round(sum(debit),2) debit,round(sum(credit),2) credit,round(sum(debit-credit),2) diff from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted';
