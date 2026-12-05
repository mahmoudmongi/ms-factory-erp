-- Inventory valuation is derived from the immutable stock movement ledger.
-- Weighted-average carrying value is computed per branch, warehouse, product and variant.
create index if not exists stock_movements_valuation_idx
  on public.stock_movements(branch_id, warehouse_id, product_id, variant_id, movement_date)
  include (quantity_in, quantity_out, unit_cost);

create or replace view public.inventory_valuation
with (security_invoker = true)
as
select
  sm.organization_id,
  sm.branch_id,
  sm.warehouse_id,
  w.code as warehouse_code,
  w.name_ar as warehouse_name_ar,
  w.name_en as warehouse_name_en,
  w.warehouse_type,
  sm.product_id,
  p.sku,
  p.name_ar as product_name_ar,
  p.name_en as product_name_en,
  p.product_kind,
  sm.variant_id,
  pv.size_code,
  pv.color_code,
  sum(sm.quantity_in) as total_in_quantity,
  sum(sm.quantity_out) as total_out_quantity,
  sum(sm.quantity_in - sm.quantity_out) as quantity_on_hand,
  round(sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost), 4) as inventory_value,
  case
    when sum(sm.quantity_in - sm.quantity_out) > 0
      then round(
        sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost)
        / sum(sm.quantity_in - sm.quantity_out), 6
      )
    else 0
  end as average_unit_cost,
  min(sm.movement_date) as first_movement_at,
  max(sm.movement_date) as last_movement_at,
  count(*)::bigint as movement_count,
  case
    when sum(sm.quantity_in - sm.quantity_out) < 0 then 'negative'
    when sum(sm.quantity_in - sm.quantity_out) = 0 then 'zero'
    when sum((sm.quantity_in - sm.quantity_out) * sm.unit_cost) <= 0 then 'unvalued'
    else 'valued'
  end as valuation_status
from public.stock_movements sm
join public.warehouses w on w.id = sm.warehouse_id
join public.products p on p.id = sm.product_id
left join public.product_variants pv on pv.id = sm.variant_id
group by
  sm.organization_id, sm.branch_id, sm.warehouse_id, w.code, w.name_ar, w.name_en,
  w.warehouse_type, sm.product_id, p.sku, p.name_ar, p.name_en, p.product_kind,
  sm.variant_id, pv.size_code, pv.color_code;

revoke all on public.inventory_valuation from anon;
grant select on public.inventory_valuation to authenticated;

comment on view public.inventory_valuation is
'Current inventory carrying value derived from posted stock movements. Weighted-average unit cost is calculated per branch, warehouse, product and variant. It does not represent FIFO aging layers.';
