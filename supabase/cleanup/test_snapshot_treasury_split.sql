\pset pager off
\pset format aligned
\echo '=== cash docs allocation ==='
select c.document_type,c.payment_method,
       count(*) as docs,
       count(*) filter (where c.cash_box_id is not null) as cash_box_docs,
       count(*) filter (where c.bank_account_id is not null) as bank_docs,
       count(*) filter (where c.wallet_account_id is not null) as wallet_docs,
       round(sum(c.amount),2) as total
from public.cash_documents c
group by 1,2 order by 1,2;
\echo '=== cash box usage ==='
select cb.account_code,cb.name_ar,cb.name_en,cb.gl_account_id,
       count(c.id) as docs, round(coalesce(sum(c.amount),0),2) as amount
from public.cash_boxes cb left join public.cash_documents c on c.cash_box_id=cb.id
group by cb.id order by cb.account_code;
\echo '=== bank usage ==='
select ba.bank_code,ba.bank_name_ar,ba.gl_account_id,ba.wallet_account_id,
       count(c.id) as docs, round(coalesce(sum(c.amount),0),2) as amount
from public.bank_accounts ba left join public.cash_documents c on c.bank_account_id=ba.id
group by ba.id order by ba.bank_code;
\echo '=== GL lines on cash account with descriptions containing MGR-CASH ==='
select j.journal_number,j.journal_date,jl.account_code,jl.debit,jl.credit,jl.description
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and (jl.description ilike '%MGR-CASH%' or j.journal_number ilike '%MGR-CASH%')
order by j.journal_date,j.journal_number limit 100;
\echo '=== sales invoices with header discount and their journal lines ==='
select d.document_number,d.document_date,d.header_discount_amount,si.journal_id,
       (select round(sum(jl.debit-jl.credit),2) from public.journal_lines jl where jl.journal_id=si.journal_id and jl.account_code='6120') as discount_6120,
       (select round(sum(jl.debit-jl.credit),2) from public.journal_lines jl where jl.journal_id=si.journal_id and jl.account_code='1200') as ar_1200
from public.documents d join public.sales_invoices si on si.document_id=d.id
where coalesce(d.header_discount_amount,0)>0 order by d.document_date,d.document_number;
\echo '=== purchase invoices with any discount ==='
select d.document_number,d.document_date,d.header_discount_amount,
       (select round(sum(dl.discount_amount),2) from public.document_lines dl where dl.document_id=d.id) as line_discount,
       pi.journal_id,
       (select round(sum(jl.debit-jl.credit),2) from public.journal_lines jl where jl.journal_id=pi.journal_id and jl.account_code='4910') as disc_4910
from public.documents d join public.purchase_invoices pi on pi.document_id=d.id
where coalesce(d.header_discount_amount,0)>0
   or exists(select 1 from public.document_lines dl where dl.document_id=d.id and dl.discount_amount>0)
order by d.document_date,d.document_number;
\echo '=== production orders all ==='
select id,order_number,product_id,planned_quantity,produced_quantity,rejected_quantity,status,planned_start,planned_end,notes
from public.production_orders order by created_at;
\echo '=== subcontract jobs all ==='
select id,job_number,product_id,planned_quantity,received_quantity,labor_cost,status,sent_at,expected_return_date,notes
from public.subcontract_jobs order by created_at;
\echo '=== subcontract tables ==='
select table_name from information_schema.tables where table_schema='public' and table_name like '%subcontract%' order by table_name;
