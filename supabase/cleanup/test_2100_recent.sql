\pset pager off
\pset format aligned
select j.journal_number,j.journal_date,j.description,j.status,j.created_at,jl.debit,jl.credit,jl.description
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where jl.account_code='2100' and j.created_at >= '2026-12-23 19:00:00+00'
order by j.created_at desc;
