\pset pager off
\pset format aligned
\echo '=== items where FIFO layer quantity differs from movement balance ==='
with m as (
  select product_id, warehouse_id, round(sum(quantity_in - quantity_out), 4) as movement_qty
  from public.stock_movements
  group by product_id, warehouse_id
), l as (
  select product_id, warehouse_id, round(sum(quantity_remaining), 4) as layer_qty,
         round(sum(quantity_remaining * unit_cost), 2) as layer_value
  from public.stock_cost_layers
  group by product_id, warehouse_id
)
select p.sku, p.name_ar, w.code as warehouse,
       coalesce(m.movement_qty, 0) as movement_qty,
       coalesce(l.layer_qty, 0) as layer_qty,
       round(coalesce(l.layer_qty, 0) - coalesce(m.movement_qty, 0), 4) as diff_qty,
       coalesce(l.layer_value, 0) as layer_value
from m
full join l on l.product_id = m.product_id and l.warehouse_id = m.warehouse_id
join public.products p on p.id = coalesce(m.product_id, l.product_id)
join public.warehouses w on w.id = coalesce(m.warehouse_id, l.warehouse_id)
where abs(coalesce(l.layer_qty, 0) - coalesce(m.movement_qty, 0)) > 0.0001
order by abs(coalesce(l.layer_qty, 0) - coalesce(m.movement_qty, 0)) desc;

\echo '=== inventory_valuation totals vs movements ==='
select round(sum(quantity_on_hand), 4) as valuation_qty, round(sum(inventory_value), 2) as valuation_value
from public.inventory_valuation;
