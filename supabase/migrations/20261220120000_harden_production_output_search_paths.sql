-- Pin both production-output SECURITY DEFINER implementations to an empty search_path.
-- All relation and helper references in these functions are schema-qualified.
-- This is a metadata-only hardening change; it does not alter costing or ledger behavior.
begin;

alter function private.receive_production_output_impl(uuid,uuid,numeric,numeric,numeric,date,text)
  set search_path = '';

alter function private.receive_subcontract_output_impl(uuid,uuid,numeric,numeric,numeric,date,text)
  set search_path = '';

commit;
