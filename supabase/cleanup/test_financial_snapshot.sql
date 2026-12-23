\pset pager off
\pset format aligned
\echo '=== account balances by type ==='
select account_type, round(sum(jl.debit-jl.credit),2) as signed_balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted'
group by account_type order by account_type;
\echo '=== income statement accounts ==='
select a.account_code,a.name_ar,a.account_type,round(sum(jl.debit-jl.credit),2) as signed_balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_type in ('revenue','cost_of_sales','expense')
group by a.id,a.account_code,a.name_ar,a.account_type
order by a.account_code;
\echo '=== balance sheet accounts ==='
select a.account_code,a.name_ar,a.account_type,round(sum(jl.debit-jl.credit),2) as signed_balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
join public.chart_of_accounts a on a.id=jl.account_id
where j.status='posted' and a.account_type in ('asset','liability','equity')
group by a.id,a.account_code,a.name_ar,a.account_type
order by a.account_code;
\echo '=== posted sales invoice header discounts ==='
select count(*) as invoices, round(sum(d.header_discount_amount),2) as discount
from public.documents d join public.sales_invoices si on si.document_id=d.id
where d.status='posted' and coalesce(d.header_discount_amount,0)>0;
\echo '=== sales invoice header discounts by status ==='
select d.status,count(*) invoices,round(sum(d.header_discount_amount),2) discount
from public.documents d join public.sales_invoices si on si.document_id=d.id
where coalesce(d.header_discount_amount,0)>0
group by d.status order by d.status;
\echo '=== CIB net ==='
select c.document_type,count(*),round(sum(c.amount),2) total
from public.cash_documents c join public.bank_accounts b on b.id=c.bank_account_id
where b.bank_code='CIB' group by 1 order by 1;
\echo '=== 1110 lines summary ==='
select j.journal_number,j.journal_date,j.description,jl.debit,jl.credit
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and jl.account_code='1110'
order by j.journal_date,j.journal_number limit 120;
\echo '=== production operations ==='
select id,production_order_id,subcontract_job_id,operation_code,name_ar,operation_type,status,planned_quantity,completed_quantity,contractor_party_id
from public.production_operations order by operation_code;
\echo '=== Lacoste job receipts ==='
select r.* from public.subcontract_job_receipts r
join public.subcontract_jobs j on j.id=r.subcontract_job_id
where j.job_number='MGR-PO-28';
\echo '=== Lacoste job material/cost ==='
select m.* from public.subcontract_job_materials m join public.subcontract_jobs j on j.id=m.subcontract_job_id where j.job_number='MGR-PO-28';
select c.* from public.subcontract_job_costs c join public.subcontract_jobs j on j.id=c.subcontract_job_id where j.job_number='MGR-PO-28';
\echo '=== purchase invoice Hook 472 / 30972.96 ==='
select d.document_number,d.document_date,d.status,d.party_id,p.name_ar,
 (select round(sum(dl.line_total),2) from public.document_lines dl where dl.document_id=d.id) as line_total
from public.documents d join public.parties p on p.id=d.party_id
where d.document_type='purchase_invoice' and d.status='posted' and abs((select coalesce(sum(dl.line_total),0) from public.document_lines dl where dl.document_id=d.id)-30972.96)<1;
