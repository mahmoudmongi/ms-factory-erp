\pset pager off
\echo '=== full lines of MGR-ADJ-MANAGER-FINAL ==='
select l.account_code, coa.name_ar, l.party_id, l.description, l.debit, l.credit
from public.journal_lines l
join public.journals j on j.id = l.journal_id
left join public.chart_of_accounts coa on coa.id = l.account_id
where j.id = '06fccdfd-dbac-451a-af7f-c4d15ddf26c5'
order by l.account_code;

\echo '=== totals ==='
select round(sum(l.debit),2) as debit, round(sum(l.credit),2) as credit
from public.journal_lines l where l.journal_id = '06fccdfd-dbac-451a-af7f-c4d15ddf26c5';
