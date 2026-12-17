-- Drop the legacy manual material-usage RPCs.
--
-- Business rule (2026-12-17): materials issued to a production order or
-- dispatched to a subcontractor are fully consumed and capitalized into the
-- order/job cost on receipt (see 20261217100000_full_consumption_issue_costing).
-- No manual consumption/waste/return recording exists anymore in the UI, the
-- receipt path, or any test. These legacy RPCs are now dead surface: they are
-- removed entirely so no stale caller can strand an order/job or double-write
-- WIP.

drop function if exists public.record_production_material_usage(uuid,jsonb);
drop function if exists private.record_production_material_usage_impl(uuid,jsonb);
drop function if exists public.record_subcontract_material_usage(uuid,jsonb);
drop function if exists private.record_subcontract_material_usage_impl(uuid,jsonb);
