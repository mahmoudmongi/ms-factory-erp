-- product_register gains the classification columns
-- (can_manufacture / can_purchase_ready from 20261215230000).
-- The live view lists product columns explicitly (see QA pg_get_viewdef and
-- 20261208160000), so it is recreated with that exact column order and the
-- two new columns appended at the end (CREATE OR REPLACE VIEW cannot rename
-- or reorder existing columns). Definitions otherwise identical: variant
-- count + org-wide balance with services always 0.

create or replace view public.product_register
with (security_barrier=true, security_invoker=true) as
select p.id,
       p.organization_id,
       p.sku,
       p.name_ar,
       p.name_en,
       p.product_kind,
       p.base_unit,
       p.barcode,
       p.is_active,
       p.created_at,
       p.reorder_level,
       p.default_warehouse_id,
       coalesce(v.variant_count,0)::bigint as variant_count,
       case
         when p.product_kind = 'service' then 0::numeric
         else coalesce(b.qty_on_hand,0)
       end as current_balance,
       p.can_manufacture,
       p.can_purchase_ready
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
