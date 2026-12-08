-- Harden the SECURITY DEFINER subcontracting RPC implementations against
-- search_path shadowing. All application objects referenced by these routines
-- are schema-qualified; pg_catalog remains implicitly available.

begin;

alter function private.create_subcontract_job_impl(uuid, uuid, text, uuid, uuid, numeric, date, jsonb)
  set search_path = '';
alter function private.create_subcontract_job_with_variant_impl(uuid, uuid, text, uuid, uuid, uuid, numeric, date, jsonb)
  set search_path = '';
alter function private.dispatch_subcontract_materials_impl(uuid, uuid)
  set search_path = '';
alter function private.record_subcontract_material_usage_impl(uuid, jsonb)
  set search_path = '';
alter function private.add_subcontract_job_cost_impl(uuid, text, text, numeric, text, numeric, date)
  set search_path = '';
alter function private.receive_subcontract_output_impl(uuid, uuid, numeric, numeric, numeric, date, text)
  set search_path = '';

commit;
