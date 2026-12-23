\pset pager off
\pset format aligned
select j.journal_number,j.journal_date,j.description,jl.account_code,jl.debit,jl.credit,jl.description line_desc
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and jl.account_code in ('7200','2210')
order by j.journal_date,j.journal_number,jl.account_code;
