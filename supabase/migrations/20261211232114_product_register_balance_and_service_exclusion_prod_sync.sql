-- RECOVERY NOTE: Original prod_sync-named source was absent from accessible Git history.
-- Reconstructed from the semantically equivalent reviewed source 20261212160000_product_register_balance_and_service_exclusion.sql on delivery-audit-fixes-20261219.
-- Live Test schema was checked for the resulting columns, functions and views.
-- Do not replay this historical migration; Test already records it as applied.

-- Products register gains a sortable current-balance column, and services
-- leave inventory valuation entirely:
-- * product_register.current_balance lets the products list sort by highest
--   on-hand balance before pagination (services are always 0).
-- * inventory_valuation excludes product_kind='service' rows: a service is
--   sold, never stocked, so it must never contribute quantity or value to
--   warehouse balances, valuation totals, or the dashboard inventory value.

create or replace view public.product_register
with (security_barrier=true, security_invoker=true) as
select p.*,
       coalesce(v.variant_count,0)::bigint as variant_count,
       case
         when p.product_kind = 'service' then 0::numeric
         else coalesce(b.qty_on_hand,0)
       end as current_balance
from public.products p
left join (
 select pv.product_id,count(*)::bigint as variant_count
 from public.product_variants pv
 group by pv.product_id
) v on v.product_id=p.id
left join (
 select sm.product_id,
        sum(sm.quantity_in - sm.quantity_out) as qty_on_hand
 from public.stock_movements sm
 group by sm.product_id
) b on b.product_id=p.id;

revoke all on public.product_register from anon,public;
grant select on public.product_register to authenticated;

comment on view public.product_register is
'RLS-invoker product projection with variant count and org-wide current stock balance (services always 0) for highest-balance-first sorting before pagination.';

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
where p.product_kind <> 'service'
group by
  sm.organization_id, sm.branch_id, sm.warehouse_id, w.code, w.name_ar, w.name_en,
  w.warehouse_type, sm.product_id, p.sku, p.name_ar, p.name_en, p.product_kind,
  sm.variant_id, pv.size_code, pv.color_code;

revoke all on public.inventory_valuation from anon;
grant select on public.inventory_valuation to authenticated;

comment on view public.inventory_valuation is
'Current inventory carrying value derived from posted stock movements, excluding services (never stocked). Weighted-average unit cost is calculated per branch, warehouse, product and variant. It does not represent FIFO aging layers.';
