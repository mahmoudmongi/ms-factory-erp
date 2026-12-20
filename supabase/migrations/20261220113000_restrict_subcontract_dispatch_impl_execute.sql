-- Restrict direct execution of the private subcontract dispatch implementation.
-- The authenticated invoker wrapper remains able to call it.
begin;

revoke all on function public.dispatch_subcontract_materials(uuid, uuid)
  from public, anon, service_role;
grant execute on function public.dispatch_subcontract_materials(uuid, uuid)
  to authenticated;
revoke all on function private.dispatch_subcontract_materials_impl(uuid, uuid)
  from public, anon, service_role;
grant execute on function private.dispatch_subcontract_materials_impl(uuid, uuid)
  to authenticated;

commit;
