\pset pager off
\pset format aligned
\echo '=== per item per warehouse balance (items with a negative warehouse balance) ==='
select p.sku, p.name_ar, w.code as warehouse,
       round(sum(sm.quantity_in), 4) as qty_in,
       round(sum(sm.quantity_out), 4) as qty_out,
       round(sum(sm.quantity_in - sm.quantity_out), 4) as balance,
       round(sum(case when sm.movement_type = 'purchase_invoice' then sm.quantity_in else 0 end), 4) as purchases_in,
       round(sum(case when sm.movement_type = 'sales_invoice' then sm.quantity_out else 0 end), 4) as sales_out,
       round(sum(case when sm.movement_type like 'subcontract%' then sm.quantity_in - sm.quantity_out else 0 end), 4) as production_net
from public.stock_movements sm
join public.products p on p.id = sm.product_id
join public.warehouses w on w.id = sm.warehouse_id
group by p.sku, p.name_ar, w.code
having sum(sm.quantity_in - sm.quantity_out) < -0.0001
order by sum(sm.quantity_in - sm.quantity_out);

\echo '=== items whose running balance goes negative at any date ==='
with ordered as (
  select sm.product_id, sm.movement_date, sm.quantity_in, sm.quantity_out, sm.movement_type,
         sum(sm.quantity_in - sm.quantity_out) over (
           partition by sm.product_id order by sm.movement_date, sm.created_at
           rows between unbounded preceding and current row) as running
  from public.stock_movements sm
)
select p.sku, p.name_ar,
       count(*) filter (where o.running < -0.0001) as negative_days,
       round(min(o.running), 4) as worst_running,
       min(o.movement_date) filter (where o.running < -0.0001) as first_negative_date
from ordered o
join public.products p on p.id = o.product_id
group by p.sku, p.name_ar
having count(*) filter (where o.running < -0.0001) > 0
order by 4;

\echo '=== negative date pairs: sale before purchase for the same item ==='
with ordered as (
  select sm.product_id, sm.movement_date, sm.movement_type, sm.quantity_in, sm.quantity_out,
         sum(sm.quantity_in - sm.quantity_out) over (
           partition by sm.product_id order by sm.movement_date, sm.created_at
           rows between unbounded preceding and current row) as running
  from public.stock_movements sm
)
select p.name_ar, o.movement_date, o.movement_type, o.quantity_in, o.quantity_out, round(o.running, 2) as running
from ordered o
join public.products p on p.id = o.product_id
where o.running < -0.0001
order by p.name_ar, o.movement_date
limit 60;
