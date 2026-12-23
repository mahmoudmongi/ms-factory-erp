\pset pager off
\pset format aligned
select a.account_code,a.name_ar,round(sum(jl.debit-jl.credit),2) as balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_code in ('1100','1110','1200','1260','1270','2100','2300','3900','4100','4200','4900','4910','5100','6120','6150','7200')
group by a.account_code,a.name_ar order by a.account_code;
\echo '=== journal totals ==='
select round(sum(jl.debit),2) debit,round(sum(jl.credit),2) credit,round(sum(jl.debit-jl.credit),2) diff
from public.journal_lines jl join public.journals j on j.id=jl.journal_id where j.status='posted';
\echo '=== new adjustment journals ==='
select j.journal_number,j.journal_date,j.description,j.status,round(sum(jl.debit),2) debit,round(sum(jl.credit),2) credit
from public.journals j join public.journal_lines jl on jl.journal_id=j.id
where j.journal_number like 'MGR-ADJ-%' and j.created_at::date='2026-12-23'
group by j.id order by j.created_at;
