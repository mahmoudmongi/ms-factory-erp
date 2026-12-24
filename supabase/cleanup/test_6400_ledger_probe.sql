\pset pager off
\echo '=== 6400 ledger, posted journals ==='
select j.journal_number, j.journal_date, j.description as journal_description, l.description,
       l.debit, l.credit
from public.journal_lines l
join public.journals j on j.id = l.journal_id
where l.account_code = '6400' and j.status = 'posted'
order by j.journal_date, j.journal_number;

\echo '=== 6400 totals by journal prefix ==='
select split_part(j.journal_number, '-', 1) || '-' || split_part(j.journal_number, '-', 2) as prefix,
       count(*) as lines, round(sum(l.debit), 2) as debit, round(sum(l.credit), 2) as credit,
       round(sum(l.debit - l.credit), 2) as net
from public.journal_lines l
join public.journals j on j.id = l.journal_id
where l.account_code = '6400' and j.status = 'posted'
group by 1 order by 1;

\echo '=== the stock-count journals of the three returns ==='
select j.journal_number, j.journal_date, l.account_code, l.debit, l.credit, l.description
from public.stock_movements m
join public.journals j on j.id = m.journal_id
join public.journal_lines l on l.journal_id = j.id
where m.id in ('b516b3e3-f026-495a-8e28-25524ed0e489','b7e2c849-b922-4cfb-b201-02294b4cf5ae','59f9c4ab-3531-4e71-80cd-58e778a36c63')
order by j.journal_number, l.account_code;
