\pset pager off
\pset format aligned
select j.journal_number,j.journal_date,j.description,jl.account_code,jl.debit,jl.credit,jl.description line_desc
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and j.journal_number in ('MF-2DBAB4FE65B743','MF-BB95D21E4EA041','MF-2CFCAB6D706F4A','MF-31B94B37BE4745')
order by j.journal_number,jl.account_code;
