-- Public invoker wrappers call these SECURITY DEFINER implementations.
-- Authenticated execution is required; the implementations still enforce auth.uid and branch permission.
grant execute on function private.record_quality_rework_materials_impl(uuid,jsonb) to authenticated;
revoke all on function private.record_quality_rework_materials_impl(uuid,jsonb) from public,anon;
