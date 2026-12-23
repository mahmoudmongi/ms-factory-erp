\pset pager off
\pset format aligned
select movement_type,count(*) rows,round(sum(quantity_in),2) qty_in,round(sum(quantity_out),2) qty_out
from public.stock_movements where movement_type in ('sales_return','purchase_return') group by movement_type;
select round(sum(debit),2) debit,round(sum(credit),2) credit,round(sum(debit-credit),2) diff
from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted';
select a.account_code,round(sum(jl.debit-jl.credit),2) balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_code in ('1300','1320','1330','4900','5100') group by a.account_code order by a.account_code;
