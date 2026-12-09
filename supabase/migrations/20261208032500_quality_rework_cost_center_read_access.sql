drop policy if exists cost_centers_select_manufacturing on public.cost_centers;
create policy cost_centers_select_manufacturing on public.cost_centers
 for select to authenticated
 using(
  private.has_permission('production.manage',branch_id)
  or private.has_permission('production.view',branch_id)
  or private.has_permission('subcontracting.manage',branch_id)
  or private.has_permission('subcontracting.view',branch_id)
 );
