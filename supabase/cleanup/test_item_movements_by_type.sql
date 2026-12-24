\pset pager off
\pset format csv
\echo '=== movement totals per product and type ==='
select p.name_ar as product, sm.movement_type as type,
       round(sum(sm.quantity_in), 4) as qty_in,
       round(sum(sm.quantity_out), 4) as qty_out,
       round(sum(sm.quantity_in - sm.quantity_out), 4) as net
from public.stock_movements sm
join public.products p on p.id = sm.product_id
group by p.name_ar, sm.movement_type
order by p.name_ar, sm.movement_type;

\echo '=== closing balance per product ==='
select p.name_ar as product, round(sum(sm.quantity_in - sm.quantity_out), 4) as closing
from public.stock_movements sm
join public.products p on p.id = sm.product_id
group by p.name_ar
order by p.name_ar;
