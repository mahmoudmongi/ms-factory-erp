\pset pager off
\pset format aligned
with h as (select id from public.parties where name_ar like '%Hook%' limit 1),
inv as (select coalesce(sum((select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id)-coalesce(d.header_discount_amount,0)),0) total from public.documents d,h where d.party_id=h.id and d.document_type='purchase_invoice' and d.status='posted'),
pay as (select coalesce(sum(c.amount),0) total from public.cash_documents c,h where c.party_id=h.id and c.document_type='payment' and c.status='posted'),
ret as (select coalesce(sum(r.total_amount),0) total from public.purchase_returns r,h where r.party_id=h.id and r.status='posted')
select (select total from inv) invoices,(select total from pay) payments,(select total from ret) returns,
 (select total from inv)-(select total from pay)-(select total from ret) expected_balance;
select d.document_number,d.document_date,(select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id) total
from public.documents d,h where d.party_id=h.id and d.document_type='purchase_invoice' and d.status='posted'
order by d.document_date desc limit 5;
