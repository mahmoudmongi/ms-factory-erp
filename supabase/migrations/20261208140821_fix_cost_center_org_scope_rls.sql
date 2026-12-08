-- Prevent cost centers from claiming an organization different from their branch.
-- The old unqualified organization_id resolved to branches.organization_id on both sides.
drop policy if exists cost_centers_insert_branch on public.cost_centers;
drop policy if exists cost_centers_update_branch on public.cost_centers;

create policy cost_centers_insert_branch
on public.cost_centers for insert to authenticated
with check (
  private.has_permission('accounting.journal.create', branch_id)
  and exists (
    select 1
    from public.branches b
    where b.id = cost_centers.branch_id
      and b.organization_id = cost_centers.organization_id
  )
);

create policy cost_centers_update_branch
on public.cost_centers for update to authenticated
using (
  private.has_permission('accounting.journal.create', branch_id)
)
with check (
  private.has_permission('accounting.journal.create', branch_id)
  and exists (
    select 1
    from public.branches b
    where b.id = cost_centers.branch_id
      and b.organization_id = cost_centers.organization_id
  )
);
