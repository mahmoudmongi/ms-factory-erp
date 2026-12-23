\pset pager off
\pset format aligned
select id,name_ar,party_kind from public.parties where name_ar like '%Hook%';
with h as (select id from public.parties where name_ar like '%Hook%' limit 1)
select d.document_number,d.document_type,d.document_date,d.status,d.currency_code,
  coalesce((select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id),0) lines_total,
  d.header_discount_amount
from public.documents d,h where d.party_id=h.id order by d.document_date,d.document_number;
with h as (select id from public.parties where name_ar like '%Hook%' limit 1)
select c.document_number,c.document_type,c.document_date,c.status,c.amount,c.currency_code
from public.cash_documents c,h where c.party_id=h.id order by c.document_date,c.document_number;
with h as (select id from public.parties where name_ar like '%Hook%' limit 1)
select r.return_number,r.return_date,r.status,r.total_amount from public.purchase_returns r,h where r.party_id=h.id
union all
select r.return_number,r.return_date,r.status,r.total_amount from public.sales_returns r,h where r.party_id=h.id;
