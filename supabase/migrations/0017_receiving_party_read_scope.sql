drop policy if exists parties_select on public.parties;
create policy parties_select on public.parties for select to authenticated
using (private.has_org_permission(array['sales.view','purchases.view','purchases.receive','subcontracting.manage','parties.manage'],organization_id));