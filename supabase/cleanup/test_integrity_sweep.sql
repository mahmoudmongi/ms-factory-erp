\pset pager off
\echo '=== who put value in 1310 ==='
select j.journal_number, j.journal_date::date, left(j.description,50) as descr,
       round(sum(l.debit),2) as dr, round(sum(l.credit),2) as cr
from public.journal_lines l join public.journals j on j.id = l.journal_id and j.status='posted'
where l.account_code = '1310'
group by 1,2,3 order by 2;

\echo '=== Armani: movements and layers ==='
select p.name_ar, m.movement_type, m.movement_date::date, m.quantity_in, m.quantity_out, m.unit_cost,
       round(m.quantity_in*m.unit_cost - m.quantity_out*m.unit_cost,2) as move_value
from public.stock_movements m join public.products p on p.id=m.product_id
where p.name_ar like '%Armani%' order by m.movement_date;

select p.name_ar, round(sum(l.quantity_remaining),4) as layer_qty,
       round(sum(l.quantity_remaining*l.unit_cost),2) as layer_value
from public.stock_cost_layers l join public.products p on p.id=l.product_id
where p.name_ar like '%Armani%' group by 1;

\echo '=== production orders for Armani ==='
select po.order_number, po.status, po.planned_quantity, po.received_quantity, po.product_id is not null as has_product
from public.production_orders po join public.products p on p.id=po.product_id
where p.name_ar like '%Armani%';

\echo '=== GL inventory vs layers ==='
select '1300' as acct, round(sum(debit-credit),2) as net from public.journal_lines l join public.journals j on j.id=l.journal_id and j.status='posted' where l.account_code='1300'
union all select '1310', round(sum(debit-credit),2) from public.journal_lines l join public.journals j on j.id=l.journal_id and j.status='posted' where l.account_code='1310'
union all select '1320', round(sum(debit-credit),2) from public.journal_lines l join public.journals j on j.id=l.journal_id and j.status='posted' where l.account_code='1320'
union all select 'layers', round(sum(quantity_remaining*unit_cost),2) from public.stock_cost_layers;
