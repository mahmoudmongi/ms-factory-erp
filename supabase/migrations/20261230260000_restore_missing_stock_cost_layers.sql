-- Restore FIFO opening layers for stock that has no layer at all.
--
-- The Manager import and the repair scripts loaded stock_movements with
-- triggers disabled (session_replication_role=replica). The FIFO trigger
-- therefore never created stock_cost_layers, and inventory_valuation returned
-- zero value for 4,374.03 units even though the movement subledger carries
-- 505,036.33. This backfills only groups that have no layer, using the same
-- residual-average rule as the original cutover seeding in
-- 20261213145000_fifo_inventory_costing.sql. It never changes quantities,
-- unit costs, journals or the GL.

insert into public.stock_cost_layers(
  organization_id,branch_id,warehouse_id,product_id,variant_id,
  quantity_remaining,unit_cost,layer_date)
select sm.organization_id,
       sm.branch_id,
       sm.warehouse_id,
       sm.product_id,
       sm.variant_id,
       sum(sm.quantity_in - sm.quantity_out),
       greatest(0, sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost)
         / nullif(sum(sm.quantity_in - sm.quantity_out), 0)),
       min(sm.movement_date)
from public.stock_movements sm
where not exists (
  select 1
  from public.stock_cost_layers l
  where l.warehouse_id = sm.warehouse_id
    and l.product_id = sm.product_id
    and l.variant_id is not distinct from sm.variant_id
)
group by sm.organization_id, sm.branch_id, sm.warehouse_id, sm.product_id, sm.variant_id
having sum(sm.quantity_in - sm.quantity_out) > 0.000001;
