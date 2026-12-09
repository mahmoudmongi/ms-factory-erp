-- The partial-receipt function replacements revoke direct execution before this grant.
-- Keep the public wrappers invoker-secure and expose only the permission-checking private implementations.
grant execute on function private.record_quality_rework_materials_impl(uuid,jsonb),
 private.add_quality_rework_cost_impl(uuid,text,text,numeric,text,numeric,date)
to authenticated;
