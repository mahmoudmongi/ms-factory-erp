-- Restrict user/role authorization tables to read-only access from the browser.
-- All writes are performed by the authenticated admin-create-user Edge Function
-- using its server-side service role after explicit caller/target scope checks.
begin;

revoke all privileges on table
  public.roles,
  public.permissions,
  public.role_permissions,
  public.user_roles,
  public.user_branch_access,
  public.user_module_access
from public, anon, authenticated;

grant select on table
  public.roles,
  public.permissions,
  public.role_permissions,
  public.user_roles,
  public.user_branch_access,
  public.user_module_access
to authenticated;

drop policy if exists role_permissions_insert on public.role_permissions;
drop policy if exists user_roles_insert on public.user_roles;
drop policy if exists user_branch_access_insert on public.user_branch_access;

commit;
