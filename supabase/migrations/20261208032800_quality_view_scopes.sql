-- Quality roles use a dedicated module and branch-scoped read policies; they do not
-- inherit general production, subcontracting or inventory module access.
delete from public.role_permissions rp
using public.roles r,public.permissions p
where rp.role_id=r.id and rp.permission_id=p.id
 and r.code in ('quality_inspector','quality_supervisor','quality_manager')
 and p.code in ('production.view','subcontracting.view','products.view','warehouses.view','inventory.view');

create policy production_orders_select_quality on public.production_orders
 for select to authenticated using(private.has_permission('quality.view',branch_id));
create policy subcontract_jobs_select_quality on public.subcontract_jobs
 for select to authenticated using(private.has_permission('quality.view',branch_id));
create policy products_select_quality on public.products
 for select to authenticated using(private.has_org_permission(array['quality.view'],organization_id));
create policy warehouses_select_quality on public.warehouses
 for select to authenticated using(private.has_permission('quality.view',branch_id));

drop policy if exists cost_centers_select_manufacturing on public.cost_centers;
create policy cost_centers_select_manufacturing on public.cost_centers
 for select to authenticated
 using(
  private.has_permission('production.manage',branch_id)
  or private.has_permission('production.view',branch_id)
  or private.has_permission('subcontracting.manage',branch_id)
  or private.has_permission('subcontracting.view',branch_id)
  or private.has_permission('quality.view',branch_id)
 );
