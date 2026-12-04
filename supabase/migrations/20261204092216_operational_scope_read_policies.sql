-- Ensure operational roles can resolve their organization/branch scope
-- without requiring dashboard or settings permissions.
drop policy if exists organizations_select on public.organizations;
create policy organizations_select on public.organizations
for select to authenticated
using (
  private.has_org_permission(
    array[
      'dashboard.view','settings.manage','products.manage','parties.manage',
      'sales.view','sales.create','purchases.view','purchases.create',
      'inventory.view','warehouses.manage','production.manage',
      'subcontracting.manage','accounting.view','treasury.manage'
    ],
    id
  )
);

drop policy if exists branches_select on public.branches;
create policy branches_select on public.branches
for select to authenticated
using (
  private.has_any_permission(
    array[
      'dashboard.view','settings.manage','products.manage','parties.manage',
      'sales.view','sales.create','purchases.view','purchases.create',
      'inventory.view','warehouses.manage','production.manage',
      'subcontracting.manage','accounting.view','treasury.manage'
    ],
    id
  )
);

drop policy if exists warehouses_select on public.warehouses;
create policy warehouses_select on public.warehouses
for select to authenticated
using (private.has_any_permission(array['inventory.view','warehouses.manage'], branch_id));
