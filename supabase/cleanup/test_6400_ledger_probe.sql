\pset pager off
\echo '=== 3900 and 6400 current balances ==='
select l.account_code, coa.name_ar, round(sum(l.debit),2) as debit, round(sum(l.credit),2) as credit,
       round(sum(l.debit - l.credit),2) as net
from public.journal_lines l
join public.journals j on j.id = l.journal_id and j.status = 'posted'
left join public.chart_of_accounts coa on coa.id = l.account_id
where l.account_code in ('3900','6400')
group by 1,2 order by 1;

\echo '=== 3900 lines ==='
select j.journal_number, j.journal_date, l.description, l.debit, l.credit
from public.journal_lines l
join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code = '3900'
order by j.journal_date, j.journal_number;
