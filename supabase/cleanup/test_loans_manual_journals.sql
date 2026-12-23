\pset pager off
\pset format aligned
select j.journal_number,j.journal_date,j.description,j.status,
       jl.account_code,jl.debit,jl.credit,jl.description
from public.journals j join public.journal_lines jl on jl.journal_id=j.id
where jl.account_code in ('1260','1270','2300')
order by j.journal_date,j.journal_number,jl.account_code;
\echo '=== manual journals count/date range ==='
select count(*) as journals,min(journal_date) as first_date,max(journal_date) as last_date
from public.journals where journal_number like 'MGR-MJ-%';
\echo '=== journals on sample dates ==='
select j.journal_number,j.journal_date,j.description,j.status,
       string_agg(jl.account_code||':'||jl.debit||'/'||jl.credit,' | ' order by jl.account_code) as lines
from public.journals j join public.journal_lines jl on jl.journal_id=j.id
where j.journal_date in ('2026-09-06','2026-09-02','2026-08-26','2026-08-25','2026-08-24')
group by j.id order by j.journal_date,j.journal_number;
