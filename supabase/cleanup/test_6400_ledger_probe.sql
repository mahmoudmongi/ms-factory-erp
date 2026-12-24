\pset pager off
\echo '=== the MGR-ADJ journal that credited 6400 ==='
select j.id, j.journal_number, j.journal_date, j.description, j.status
from public.journals j
join public.journal_lines l on l.journal_id = j.id
where l.account_code = '6400' and j.journal_number like 'MGR-ADJ%'
group by j.id;

\echo '=== all its lines ==='
select j.journal_number, j.journal_date, l.account_code, l.party_id, l.description, l.debit, l.credit
from public.journals j
join public.journal_lines l on l.journal_id = j.id
where j.journal_number like 'MGR-ADJ%'
order by l.account_code, l.debit desc;

\echo '=== 6400 ledger, posted journals ==='
select j.journal_number, j.journal_date, j.description as journal_description, l.description,
       l.debit, l.credit
from public.journal_lines l
join public.journals j on j.id = l.journal_id
where l.account_code = '6400' and j.status = 'posted'
order by j.journal_date, j.journal_number;
