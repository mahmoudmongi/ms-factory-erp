begin;

drop policy if exists cost_centers_select_branch on public.cost_centers;
drop policy if exists cost_centers_select_manufacturing on public.cost_centers;
create policy cost_centers_select on public.cost_centers
for select to authenticated
using (
  private.has_permission('accounting.view', branch_id)
  or private.has_permission('reports.view', branch_id)
  or private.has_permission('production.manage', branch_id)
  or private.has_permission('production.view', branch_id)
  or private.has_permission('subcontracting.manage', branch_id)
  or private.has_permission('subcontracting.view', branch_id)
  or private.has_permission('quality.view', branch_id)
);

drop policy if exists production_costs_select on public.production_cost_entries;
drop policy if exists quality_rework_production_costs_select on public.production_cost_entries;
create policy production_cost_entries_select on public.production_cost_entries
for select to authenticated
using (
  exists (
    select 1 from public.production_orders o
    where o.id = production_cost_entries.production_order_id
      and private.has_any_permission(
        array['production.view','production.manage','accounting.view','reports.view'],
        o.branch_id
      )
  )
  or (
    production_rework_order_id is not null
    and private.has_permission('quality.view', branch_id)
  )
);

drop policy if exists production_orders_select on public.production_orders;
drop policy if exists production_orders_select_quality on public.production_orders;
create policy production_orders_select on public.production_orders
for select to authenticated
using (
  private.has_any_permission(
    array['production.view','production.manage','reports.view'],
    branch_id
  )
  or private.has_permission('quality.view', branch_id)
);

drop policy if exists products_select on public.products;
drop policy if exists products_select_quality on public.products;
create policy products_select on public.products
for select to authenticated
using (
  private.has_org_permission(
    array[
      'products.view','inventory.view','products.manage','sales.view',
      'purchases.view','production.view','production.manage',
      'subcontracting.view','subcontracting.manage','reports.view'
    ],
    organization_id
  )
  or private.has_org_permission(array['quality.view'], organization_id)
);

drop policy if exists subcontract_costs_select on public.subcontract_job_costs;
drop policy if exists quality_rework_subcontract_costs_select on public.subcontract_job_costs;
create policy subcontract_job_costs_select on public.subcontract_job_costs
for select to authenticated
using (
  exists (
    select 1 from public.subcontract_jobs j
    where j.id = subcontract_job_costs.subcontract_job_id
      and private.has_any_permission(
        array['subcontracting.view','subcontracting.manage','accounting.view','reports.view'],
        j.branch_id
      )
  )
  or (
    production_rework_order_id is not null
    and private.has_permission('quality.view', branch_id)
  )
);

drop policy if exists subcontract_jobs_select on public.subcontract_jobs;
drop policy if exists subcontract_jobs_select_quality on public.subcontract_jobs;
create policy subcontract_jobs_select on public.subcontract_jobs
for select to authenticated
using (
  private.has_any_permission(
    array['subcontracting.view','subcontracting.manage','reports.view'],
    branch_id
  )
  or private.has_permission('quality.view', branch_id)
);

drop policy if exists warehouses_select on public.warehouses;
drop policy if exists warehouses_select_quality on public.warehouses;
create policy warehouses_select on public.warehouses
for select to authenticated
using (
  private.has_any_permission(
    array['warehouses.view','inventory.view','warehouses.manage','reports.view'],
    branch_id
  )
  or private.has_permission('quality.view', branch_id)
);

commit;