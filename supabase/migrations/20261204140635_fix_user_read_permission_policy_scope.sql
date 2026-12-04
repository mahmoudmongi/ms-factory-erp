
drop policy if exists user_module_access_select on public.user_module_access;
create policy user_module_access_select on public.user_module_access for select to authenticated
using (private.has_permission('users.view',coalesce(branch_id,(select uba.branch_id from public.user_branch_access uba where uba.user_id=(select auth.uid()) order by uba.branch_id limit 1)))
 or private.has_permission('users.manage',coalesce(branch_id,(select uba.branch_id from public.user_branch_access uba where uba.user_id=(select auth.uid()) order by uba.branch_id limit 1))));

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
using (id=(select auth.uid()) or private.has_permission('users.view',(select uba.branch_id from public.user_branch_access uba where uba.user_id=(select auth.uid()) order by uba.branch_id limit 1)) or private.has_permission('users.manage'));
drop policy if exists roles_select on public.roles;
create policy roles_select on public.roles for select to authenticated
using (private.has_permission('users.view',(select uba.branch_id from public.user_branch_access uba where uba.user_id=(select auth.uid()) order by uba.branch_id limit 1)) or private.has_permission('users.manage'));
drop policy if exists permissions_select on public.permissions;
create policy permissions_select on public.permissions for select to authenticated
using (private.has_permission('users.view',(select uba.branch_id from public.user_branch_access uba where uba.user_id=(select auth.uid()) order by uba.branch_id limit 1)) or private.has_permission('users.manage'));
drop policy if exists role_permissions_select on public.role_permissions;
create policy role_permissions_select on public.role_permissions for select to authenticated
using (private.has_permission('users.view',(select uba.branch_id from public.user_branch_access uba where uba.user_id=(select auth.uid()) order by uba.branch_id limit 1)) or private.has_permission('users.manage'));
drop policy if exists user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles for select to authenticated
using (user_id=(select auth.uid()) or private.has_permission('users.view',(select uba.branch_id from public.user_branch_access uba where uba.user_id=(select auth.uid()) order by uba.branch_id limit 1)) or private.has_permission('users.manage'));
drop policy if exists user_branch_access_select on public.user_branch_access;
create policy user_branch_access_select on public.user_branch_access for select to authenticated
using (user_id=(select auth.uid()) or private.has_permission('users.view',(select uba.branch_id from public.user_branch_access uba where uba.user_id=(select auth.uid()) order by uba.branch_id limit 1)) or private.has_permission('users.manage'));
