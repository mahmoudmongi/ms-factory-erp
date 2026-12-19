-- Harden subcontract material dispatch RPC boundary.
-- Preserve the already-reviewed function bodies; this migration changes only
-- function execution context and EXECUTE grants. No operational rows are changed.
begin;

alter function private.dispatch_subcontract_materials_impl(uuid, uuid)
  set search_path = '';
alter function public.dispatch_subcontract_materials(uuid, uuid)
  set search_path = '';

revoke all on function private.dispatch_subcontract_materials_impl(uuid, uuid)
  from public, anon, service_role;
grant execute on function private.dispatch_subcontract_materials_impl(uuid, uuid)
  to authenticated;

revoke all on function public.dispatch_subcontract_materials(uuid, uuid)
  from public, anon, service_role;
grant execute on function public.dispatch_subcontract_materials(uuid, uuid)
  to authenticated;

commit;
