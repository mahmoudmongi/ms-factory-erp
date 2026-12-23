\pset pager off
\pset format aligned
with h as (select id from public.parties where name_ar like '%Hook%' limit 1)
select j.journal_number,j.journal_date,j.description,jl.account_code,jl.debit,jl.credit,jl.description line_desc
from public.journal_lines jl join public.journals j on j.id=jl.journal_id,h
where jl.party_id=h.id and j.status='posted'
order by j.journal_date,j.journal_number;
with h as (select id from public.parties where name_ar like '%Hook%' limit 1)
select d.document_number,d.document_type,d.document_date,d.status,d.currency_code,d.exchange_rate,
 (select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id) total
from public.documents d,h where d.party_id=h.id and d.status<>'posted' order by d.document_date;
