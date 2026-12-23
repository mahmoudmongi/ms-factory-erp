\pset pager off
\pset format aligned
\echo '=== subcontract jobs with product names ==='
select sj.job_number,sj.status,sj.planned_quantity,sj.received_quantity,
       p.sku,p.name_ar,p.name_en,sj.notes
from public.subcontract_jobs sj left join public.products p on p.id=sj.product_id
order by sj.job_number;
\echo '=== production operations count ==='
select operation_type,count(*) from public.production_operations group by operation_type order by 1;
\echo '=== external operations for subcontract jobs ==='
select po.production_order_id,po.subcontract_job_id,po.operation_code,po.name_ar,po.operation_type,po.status,po.planned_quantity,po.completed_quantity,po.contractor_party_id
from public.production_operations po
where po.operation_type='external'
order by po.created_at;
\echo '=== products matching Lacoste/embroidery ==='
select id,sku,name_ar,name_en,product_kind,is_active from public.products
where name_ar ilike '%lacoste%' or name_en ilike '%lacoste%' or name_ar ilike '%تطريز%' or name_ar ilike '%تطريز%'
order by sku;
\echo '=== CIB cash documents net ==='
select c.document_type,count(*),round(sum(c.amount),2) as total
from public.cash_documents c join public.bank_accounts b on b.id=c.bank_account_id
where b.bank_code='CIB' group by 1;
\echo '=== 1110 journal lines by source ==='
select j.journal_number,j.journal_date,j.description,jl.account_code,jl.debit,jl.credit
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and jl.account_code='1110'
order by j.journal_date,j.journal_number limit 200;
\echo '=== sales invoice header discounts posted only ==='
select d.status,count(*),round(sum(d.header_discount_amount),2) as discount
from public.documents d join public.sales_invoices si on si.document_id=d.id
where coalesce(d.header_discount_amount,0)>0
group by d.status order by d.status;
\echo '=== sales invoice 6120 totals by status ==='
select d.status,count(*),round(sum(coalesce((select sum(jl.debit-jl.credit) from public.journal_lines jl where jl.journal_id=si.journal_id and jl.account_code='6120'),0)),2) as disc6120
from public.documents d join public.sales_invoices si on si.document_id=d.id
where coalesce(d.header_discount_amount,0)>0
group by d.status;
\echo '=== purchase discount lines/source account journals ==='
select j.journal_number,j.journal_date,j.description,jl.account_code,jl.debit,jl.credit
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and jl.account_code in ('4910','6120','6150')
order by j.journal_date,j.journal_number limit 200;
\echo '=== cash box net by documents ==='
select cb.account_code,cb.name_ar,
 round(sum(case when c.document_type='receipt' then c.amount else 0 end),2) as receipts,
 round(sum(case when c.document_type='payment' then c.amount else 0 end),2) as payments,
 round(sum(case when c.document_type='receipt' then c.amount else -c.amount end),2) as net
from public.cash_boxes cb left join public.cash_documents c on c.cash_box_id=cb.id
group by cb.id order by cb.account_code;
\echo '=== bank net by documents ==='
select ba.bank_code,
 round(sum(case when c.document_type='receipt' then c.amount else 0 end),2) as receipts,
 round(sum(case when c.document_type='payment' then c.amount else 0 end),2) as payments,
 round(sum(case when c.document_type='receipt' then c.amount else -c.amount end),2) as net
from public.bank_accounts ba left join public.cash_documents c on c.bank_account_id=ba.id
group by ba.id order by ba.bank_code;
