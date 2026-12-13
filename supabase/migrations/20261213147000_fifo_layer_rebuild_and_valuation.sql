-- Retrospective FIFO layer rebuild + layer-based inventory valuation
-- (management decision 2026-12-13 after the all-invoice FIFO review).
--
-- Review findings on QA (org MSF): every posted sales/purchase invoice
-- journal ties to its stock movements (differences are rounding cents
-- only: sales 0.03 over 136 invoices, purchases 0.05 over 93). The
-- remaining distortion was purely the costing formula: historical
-- outbound reliefs were priced at weighted average, so in rising prices
-- COGS was cumulatively overstated and remaining stock understated.
-- Two independent reconstructions of true FIFO remaining value agree to
-- the cent (final-state window allocation and chronological simulation
-- with negative-stock deficit carry): 1300 = 197,410.02 and
-- 1320 = 384,379.37, i.e. 51,699.01 above the post-cutover carrying
-- amount (195,782.26 / 334,308.12).
--
-- This migration:
--   1. Rebuilds stock_cost_layers from the movement history: the seeded
--      opening layers (source_movement_id is null) are replaced by the
--      exact remaining portion of every inbound movement under FIFO
--      (oldest inbound consumed first per warehouse/product/variant).
--      Trigger-created layers (source_movement_id not null, i.e. real
--      post-cutover receipts) are untouched; on a clean database this is
--      a no-op. The matching retained-earnings restatement journal is a
--      QA data operation recorded in PROJECT_LOG (amounts are live-data
--      specific and intentionally not hardcoded here).
--   2. Redefines public.inventory_valuation so inventory_value comes
--      from the FIFO layer ledger (value of units actually on hand),
--      while quantities and movement counts still derive from
--      stock_movements. average_unit_cost becomes layer value / on-hand
--      quantity for display continuity.

delete from public.stock_cost_layers where source_movement_id is null;

with mov as (
  select sm.id, sm.organization_id, sm.branch_id, sm.warehouse_id, sm.product_id,
         sm.variant_id, sm.movement_date, sm.quantity_in, sm.quantity_out, sm.unit_cost
  from public.stock_movements sm
), inbound as (
  select m.*,
         sum(m.quantity_in) over (
           partition by m.branch_id, m.warehouse_id, m.product_id,
                        coalesce(m.variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
           order by m.movement_date, m.id
           rows between unbounded preceding and current row
         ) as cum_in
  from mov m where m.quantity_in > 0
), outbound as (
  select branch_id, warehouse_id, product_id,
         coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid) as vk,
         sum(quantity_out) as tot_out
  from mov where quantity_out > 0
  group by 1, 2, 3, 4
), remaining as (
  select l.*,
         greatest(0, l.quantity_in - greatest(0,
           least(l.cum_in, coalesce(o.tot_out, 0)) - (l.cum_in - l.quantity_in))) as rem_qty
  from inbound l
  left join outbound o
    on o.branch_id = l.branch_id and o.warehouse_id = l.warehouse_id
   and o.product_id = l.product_id
   and o.vk = coalesce(l.variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
)
insert into public.stock_cost_layers(
  organization_id, branch_id, warehouse_id, product_id, variant_id,
  quantity_remaining, unit_cost, layer_date, source_movement_id)
select organization_id, branch_id, warehouse_id, product_id, variant_id,
       rem_qty, unit_cost, movement_date, id
from remaining
where rem_qty > 0.000001
on conflict (source_movement_id) where source_movement_id is not null do nothing;

create or replace view public.inventory_valuation
with (security_invoker = true)
as
with lay as (
  select l.warehouse_id, l.product_id, l.variant_id,
         sum(l.quantity_remaining * l.unit_cost) as layer_value
  from public.stock_cost_layers l
  where l.quantity_remaining > 0
  group by l.warehouse_id, l.product_id, l.variant_id
)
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
  round(coalesce(lay.layer_value, 0), 4) as inventory_value,
  case
    when sum(sm.quantity_in - sm.quantity_out) > 0
      then round(coalesce(lay.layer_value, 0) / sum(sm.quantity_in - sm.quantity_out), 6)
    else 0
  end as average_unit_cost,
  min(sm.movement_date) as first_movement_at,
  max(sm.movement_date) as last_movement_at,
  count(*)::bigint as movement_count,
  case
    when sum(sm.quantity_in - sm.quantity_out) < 0 then 'negative'
    when sum(sm.quantity_in - sm.quantity_out) = 0 then 'zero'
    when coalesce(lay.layer_value, 0) <= 0 then 'unvalued'
    else 'valued'
  end as valuation_status
from public.stock_movements sm
join public.warehouses w on w.id = sm.warehouse_id
join public.products p on p.id = sm.product_id
left join public.product_variants pv on pv.id = sm.variant_id
left join lay
  on lay.warehouse_id = sm.warehouse_id and lay.product_id = sm.product_id
 and lay.variant_id is not distinct from sm.variant_id
where p.product_kind <> 'service'
group by
  sm.organization_id, sm.branch_id, sm.warehouse_id, w.code, w.name_ar, w.name_en,
  w.warehouse_type, sm.product_id, p.sku, p.name_ar, p.name_en, p.product_kind,
  sm.variant_id, pv.size_code, pv.color_code, lay.layer_value;

revoke all on public.inventory_valuation from anon;
grant select on public.inventory_valuation to authenticated;

comment on view public.inventory_valuation is
'Current inventory carrying value from the FIFO layer ledger (stock_cost_layers): value of units on hand at their receipt-layer costs, excluding services. Quantities derive from posted stock movements; average_unit_cost is layer value divided by on-hand quantity.';
