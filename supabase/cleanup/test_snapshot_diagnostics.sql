\pset pager off
\pset format aligned
\echo '=== columns wallet/bank/cash/returns/production ==='
select table_name, column_name, data_type
from information_schema.columns
where table_schema='public'
  and table_name in ('wallet_accounts','bank_accounts','cash_boxes','cash_documents','purchase_returns','sales_returns','production_orders','subcontract_jobs','subcontract_job_stages','manufacturing_orders')
order by table_name, ordinal_position;
\echo '=== wallets ==='
select jsonb_pretty(jsonb_agg(to_jsonb(w) order by w.wallet_code)) from public.wallet_accounts w;
\echo '=== banks ==='
select jsonb_pretty(jsonb_agg(to_jsonb(b) order by b.bank_code)) from public.bank_accounts b;
\echo '=== cash boxes ==='
select jsonb_pretty(jsonb_agg(to_jsonb(c) order by c.account_code)) from public.cash_boxes c;
\echo '=== treasury GL accounts ==='
select account_code,name_ar,name_en,account_type,normal_balance,is_active,allow_posting,cash_flow_category
from public.chart_of_accounts
where account_code similar to '(11|12|13|21|39|42|49|50|61|64)%'
order by account_code;
\echo '=== treasury GL balances from posted journals ==='
select jl.account_code, round(sum(jl.debit-jl.credit),2) as balance
from public.journal_lines jl join public.journals j on j.id=jl.journal_id
where j.status='posted' and jl.account_code similar to '(11|12|21|39|42|49|50|61|64)%'
group by jl.account_code order by jl.account_code;
\echo '=== wallet/bank/cash linked documents ==='
select c.document_type, c.payment_method, count(*) as docs, round(sum(c.amount),2) as amount,
       count(*) filter (where c.wallet_account_id is not null) as wallet_docs,
       count(*) filter (where c.bank_account_id is not null) as bank_docs
from public.cash_documents c
group by c.document_type,c.payment_method order by 1,2;
\echo '=== MGR-CASH documents ==='
select c.document_number,c.document_date,c.document_type,c.payment_method,c.amount,c.status,
       c.cash_box_id,c.bank_account_id,c.wallet_account_id,c.journal_id
from public.cash_documents c
where c.document_number like 'MGR-CASH%' or c.document_number like '%CASH-2%' or c.document_number like '%CASH-3%' or c.document_number like '%CASH-4%'
order by c.document_date,c.document_number;
\echo '=== returns counts ==='
select 'sales_returns' as tbl, count(*) as rows, coalesce(round(sum(total_amount),2),0) as total from public.sales_returns
union all
select 'purchase_returns', count(*), coalesce(round(sum(total_amount),2),0) from public.purchase_returns;
\echo '=== invoice discounts ==='
select document_type, count(*) docs, round(sum(coalesce(header_discount_amount,0)),2) header_discount,
       (select round(sum(dl.discount_amount),2) from public.document_lines dl join public.documents d2 on d2.id=dl.document_id where d2.document_type=d.document_type) line_discount
from public.documents d
where document_type in ('sales_invoice','purchase_invoice')
group by document_type;
\echo '=== Lacoste production orders ==='
select jsonb_pretty(jsonb_agg(to_jsonb(p) order by p.created_at desc)) from public.production_orders p where p.order_number ilike '%lacoste%' or p.notes ilike '%lacoste%';
\echo '=== Lacoste manufacturing orders ==='
select jsonb_pretty(jsonb_agg(to_jsonb(m) order by m.created_at desc)) from public.manufacturing_orders m where m.order_number ilike '%lacoste%' or m.notes ilike '%lacoste%';
\echo '=== subcontract jobs summary ==='
select status,count(*) from public.subcontract_jobs group by status order by status;
