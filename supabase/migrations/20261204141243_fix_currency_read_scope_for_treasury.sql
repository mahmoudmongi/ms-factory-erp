drop policy if exists currencies_select on public.currencies;
create policy currencies_select on public.currencies for select to authenticated
using(exists(select 1 from public.user_branch_access uba where uba.user_id=(select auth.uid())
 and private.has_any_permission(array['dashboard.view','sales.view','purchases.view','inventory.view','accounting.view','treasury.view','treasury.manage','settings.manage'],uba.branch_id)));