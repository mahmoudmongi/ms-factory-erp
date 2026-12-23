\pset pager off
\pset format aligned
select 'sales_returns' kind,count(*) rows,round(sum(total_amount),2) total from public.sales_returns
union all
select 'purchase_returns',count(*),round(sum(total_amount),2) from public.purchase_returns;
select 'sales_return_lines' kind,count(*) rows from public.sales_return_lines
union all
select 'purchase_return_lines',count(*) from public.purchase_return_lines;
select a.account_code,round(sum(jl.debit-jl.credit),2) balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_code in ('1200','2100','4200','4900','5100')
group by a.account_code order by a.account_code;
