
drop policy if exists branches_select on public.branches;
create policy branches_select on public.branches for select to authenticated
using(private.has_any_permission(array['dashboard.view','settings.view','settings.manage','users.view','users.manage','products.view','products.manage','parties.view','parties.manage','sales.view','sales.create','purchases.view','purchases.create','inventory.view','warehouses.view','warehouses.manage','production.view','production.manage','subcontracting.view','subcontracting.manage','accounting.view','treasury.view','treasury.manage','reports.view'],id));
drop policy if exists organizations_select on public.organizations;
create policy organizations_select on public.organizations for select to authenticated
using(private.has_org_permission(array['dashboard.view','settings.view','settings.manage','users.view','users.manage','products.view','products.manage','parties.view','parties.manage','sales.view','sales.create','purchases.view','purchases.create','inventory.view','warehouses.view','warehouses.manage','production.view','production.manage','subcontracting.view','subcontracting.manage','accounting.view','treasury.view','treasury.manage','reports.view'],id));
