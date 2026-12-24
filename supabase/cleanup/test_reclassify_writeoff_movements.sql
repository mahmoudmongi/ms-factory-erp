-- Reclassify the 170 units that Manager reports as inventory write-offs
-- (شطب المخزون) but were imported with movement_type='purchase_return'
-- although no purchase return document backs them. Quantities, costs and
-- journals are untouched: the stock count already removed the goods and
-- charged 6400 / credited 1300|1320, which is exactly the write-off posting.

\pset pager off

\echo '=== before ==='
select p.name_ar as product, w.code as warehouse, m.movement_type, m.quantity_out, m.unit_cost
from public.stock_movements m
join public.products p on p.id = m.product_id
join public.warehouses w on w.id = m.warehouse_id
where m.id in (
  '27486279-8b2e-4c64-974b-ce354adb58bd',
  'b0e9997a-ff85-4973-8ce0-d4d3d8deb63e',
  'b3d689d0-43ad-469f-8edc-730d7c80284e',
  '98c53cd9-dbc9-4322-83ca-e428836ee0f6',
  'cf12fc24-c8b8-4295-a2d2-da7309df86be'
)
order by p.name_ar;

begin;

create temp table writeoff_target on commit drop as
select m.id, m.organization_id, m.branch_id, m.quantity_out, m.unit_cost
from public.stock_movements m
where m.id in (
  '27486279-8b2e-4c64-974b-ce354adb58bd',
  'b0e9997a-ff85-4973-8ce0-d4d3d8deb63e',
  'b3d689d0-43ad-469f-8edc-730d7c80284e',
  '98c53cd9-dbc9-4322-83ca-e428836ee0f6',
  'cf12fc24-c8b8-4295-a2d2-da7309df86be'
)
  and m.movement_type = 'purchase_return'
  and m.purchase_return_id is null;

update public.stock_movements m
set movement_type = 'stock_write_off'
from writeoff_target t
where m.id = t.id;

insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
select t.organization_id, t.branch_id, null, 'inventory.movement.reclassified', 'stock_movements', t.id,
       jsonb_build_object('movement_type', 'purchase_return'),
       jsonb_build_object('movement_type', 'stock_write_off',
                          'reason', 'goods scrapped, not returned to supplier',
                          'quantity', t.quantity_out, 'unit_cost', t.unit_cost)
from writeoff_target t;

commit;

\echo '=== after ==='
select p.name_ar as product, w.code as warehouse, m.movement_type, m.quantity_out, m.unit_cost
from public.stock_movements m
join public.products p on p.id = m.product_id
join public.warehouses w on w.id = m.warehouse_id
where m.id in (
  '27486279-8b2e-4c64-974b-ce354adb58bd',
  'b0e9997a-ff85-4973-8ce0-d4d3d8deb63e',
  'b3d689d0-43ad-469f-8edc-730d7c80284e',
  '98c53cd9-dbc9-4322-83ca-e428836ee0f6',
  'cf12fc24-c8b8-4295-a2d2-da7309df86be'
)
order by p.name_ar;

\echo '=== remaining purchase_return movements without a return document ==='
select p.name_ar as product, w.code as warehouse, m.quantity_out, m.unit_cost,
       round(m.quantity_out * m.unit_cost, 2) as value
from public.stock_movements m
join public.products p on p.id = m.product_id
join public.warehouses w on w.id = m.warehouse_id
where m.movement_type = 'purchase_return' and m.purchase_return_id is null
order by p.name_ar;

\echo '=== control: stock total and layer consistency ==='
select round(sum(quantity_in - quantity_out), 4) as total_qty from public.stock_movements;
select count(*) as products_with_layer_mismatch
from (
  select m.product_id, m.warehouse_id,
         round(sum(m.quantity_in - m.quantity_out), 4) as mv
  from public.stock_movements m group by 1, 2
) x
join (
  select product_id, warehouse_id, round(sum(quantity_remaining), 4) as lq
  from public.stock_cost_layers group by 1, 2
) y on y.product_id = x.product_id and y.warehouse_id = x.warehouse_id
where abs(x.mv - y.lq) > 0.0001;
