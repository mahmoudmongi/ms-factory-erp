\pset pager off
\echo '=== chart of accounts (3xxx/4xxx/3900/4900) with balances ==='
select coa.account_code, coa.name_ar, coa.account_type, coa.normal_balance,
       round(coalesce((select sum(l.debit-l.credit) from public.journal_lines l
                        join public.journals j on j.id=l.journal_id and j.status='posted'
                       where l.account_id = coa.id),0),2) as net_dr
from public.chart_of_accounts coa
where coa.account_code like '3%' or coa.account_code in ('3900','4900','1310')
order by coa.account_code;
