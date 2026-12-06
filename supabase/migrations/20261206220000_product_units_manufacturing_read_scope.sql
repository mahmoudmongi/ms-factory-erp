-- Manufacturing users need read access to each product's configured unit conversions.
drop policy if exists product_units_select on public.product_units;
create policy product_units_select on public.product_units
for select to authenticated
using (
  exists (
    select 1 from public.products p
    where p.id=product_units.product_id
      and private.has_org_permission(
        array['products.view','inventory.view','products.manage','production.manage','subcontracting.manage'],
        p.organization_id
      )
  )
);
