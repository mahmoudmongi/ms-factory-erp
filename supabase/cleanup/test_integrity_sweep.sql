\pset pager off
\echo '=== purchase return lines without movement ==='
select r.return_number, r.return_date, p.name_ar, l.returned_quantity, l.base_quantity, l.unit_code
from public.purchase_return_lines l
join public.purchase_returns r on r.id = l.purchase_return_id
join public.products p on p.id = l.product_id
where l.stock_movement_id is null order by r.return_number;

\echo '=== sales return lines without movement ==='
select r.return_number, r.return_date, p.name_ar, l.returned_quantity, l.base_quantity, l.unit_code
from public.sales_return_lines l
join public.sales_returns r on r.id = l.sales_return_id
join public.products p on p.id = l.product_id
where l.stock_movement_id is null order by r.return_number;

\echo '=== candidate unlinked movements per product ==='
select p.name_ar, m.movement_type, m.movement_date::date, m.quantity_in, m.quantity_out,
       m.sales_return_id is not null as sales_ret, m.purchase_return_id is not null as purch_ret,
       m.source_document_id
from public.stock_movements m join public.products p on p.id = m.product_id
where m.sales_return_id is null and m.purchase_return_id is null
  and m.movement_type not in ('purchase_invoice','subcontract_receipt','subcontract_sent')
order by p.name_ar, m.movement_date;

\echo '=== 1310 current balance ==='
select round(sum(l.debit - l.credit), 4) as wip_1310
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status = 'posted'
where l.account_code = '1310';
