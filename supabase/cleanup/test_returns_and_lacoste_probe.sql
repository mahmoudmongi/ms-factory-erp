\pset pager off
\pset format aligned
\echo '=== credit/debit note journals ==='
select j.journal_number,j.journal_date,j.description,j.status,jl.account_code,jl.debit,jl.credit,jl.description
from public.journals j join public.journal_lines jl on jl.journal_id=j.id
where j.journal_number like 'MGR-MJ-CN%' or j.journal_number like 'MGR-MJ-DN%'
order by j.journal_number,jl.account_code;
\echo '=== Lacoste receipt journal ==='
select j.journal_number,j.journal_date,j.description,j.status,jl.account_code,jl.debit,jl.credit
from public.subcontract_job_receipts r join public.journals j on j.id=r.journal_id
join public.journal_lines jl on jl.journal_id=j.id
join public.subcontract_jobs s on s.id=r.subcontract_job_id
where s.job_number='MGR-PO-28' order by jl.account_code;
\echo '=== Lacoste sale journal ==='
select j.journal_number,j.description,jl.account_code,jl.debit,jl.credit
from public.stock_movements sm join public.journals j on j.id=sm.journal_id
join public.journal_lines jl on jl.journal_id=j.id
where sm.product_id=(select id from public.products where sku='MGR-0051')
  and sm.movement_type='sales_invoice' order by jl.account_code;
\echo '=== subcontractors ==='
select id,party_code,name_ar,party_kind from public.parties where party_kind in ('subcontractor','supplier') and (name_ar like '%شكري%' or name_ar like '%تطريز%' or name_ar like '%Hook%') order by name_ar;
\echo '=== invoice refs existence ==='
select 'SI-'||r as ref,'sales' kind,d.document_number,d.document_date,d.status from (values ('122'),('115'),('117'),('100'),('109'),('108'),('98'),('88')) v(r) left join public.documents d on d.document_number='MGR-SI-'||r and d.document_type='sales_invoice'
union all
select 'PI-'||r,'purchase',d.document_number,d.document_date,d.status from (values ('87'),('92'),('83'),('82'),('59'),('16'),('1'),('3')) v(r) left join public.documents d on d.document_number='MGR-PI-'||r and d.document_type='purchase_invoice'
order by kind,ref;
\echo '=== invoice lines for return invoices ==='
select d.document_number,d.document_type,dl.product_id,p.sku,p.name_ar,dl.quantity,dl.unit_price,dl.line_total
from public.documents d join public.document_lines dl on dl.document_id=d.id join public.products p on p.id=dl.product_id
where d.document_number in ('MGR-SI-122','MGR-SI-115','MGR-SI-117','MGR-SI-100','MGR-SI-109','MGR-SI-108','MGR-SI-98','MGR-SI-88','MGR-PI-87','MGR-PI-92','MGR-PI-83','MGR-PI-82','MGR-PI-59','MGR-PI-16','MGR-PI-1','MGR-PI-3')
order by d.document_number,dl.id;
