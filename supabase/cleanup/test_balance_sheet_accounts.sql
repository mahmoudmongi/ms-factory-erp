\pset pager off
\pset format aligned
select a.account_code,a.name_ar,a.account_type,
  round(sum(jl.debit),2) debit,round(sum(jl.credit),2) credit,
  round(sum(jl.debit-jl.credit),2) balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_type in ('asset','liability','equity')
group by a.account_code,a.name_ar,a.account_type
having abs(sum(jl.debit-jl.credit))>0.001
order by a.account_type,a.account_code;
