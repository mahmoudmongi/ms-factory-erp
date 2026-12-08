-- Exposes an RLS-invoker product projection with an aggregate variant count.
-- This lets variant-count sorting happen before pagination in PostgreSQL.
create or replace view public.product_register
with (security_barrier=true, security_invoker=true) as
select p.*,
       coalesce(v.variant_count,0)::bigint as variant_count
from public.products p
left join (
 select pv.product_id,count(*)::bigint as variant_count
 from public.product_variants pv
 group by pv.product_id
) v on v.product_id=p.id;

revoke all on public.product_register from anon,public;
grant select on public.product_register to authenticated;
