\pset pager off
\pset format aligned
\echo '=== purchase invoices for Hook around 2026-12-03 ==='
select d.document_number,d.document_date,d.status,p.name_ar,
       round((select sum(dl.line_total) from public.document_lines dl where dl.document_id=d.id),2) total,
       d.id
from public.documents d join public.parties p on p.id=d.party_id
where d.document_type='purchase_invoice' and p.name_ar like '%Hook%'
order by d.document_date desc limit 30;
\echo '=== Lacoste product stock movements ==='
select sm.movement_date,sm.movement_type,sm.quantity_in,sm.quantity_out,sm.unit_cost,sm.warehouse_id,sm.subcontract_job_id,sm.source_document_id
from public.stock_movements sm join public.products p on p.id=sm.product_id
where p.sku='MGR-0051' order by sm.movement_date,sm.id;
\echo '=== Lacoste sales invoice lines ==='
select d.document_number,d.document_date,d.status,dl.quantity,dl.unit_price,dl.line_total
from public.document_lines dl join public.documents d on d.id=dl.document_id join public.products p on p.id=dl.product_id
where p.sku='MGR-0051' and d.document_type='sales_invoice' order by d.document_date;
\echo '=== 4200 lines ==='
select j.journal_number,j.journal_date,j.description,jl.debit,jl.credit
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and jl.account_code='4200' order by j.journal_date,j.journal_number;
\echo '=== parties for return customers ==='
select id,party_code,name_ar,party_kind from public.parties where name_ar like '%محمد البطاط%' or name_ar like '%Tommy%' or name_ar like '%خوليو%' or name_ar like '%جاكار%' order by name_ar;
