-- Forward-only cleanup: these legacy material-usage RPCs are superseded by
-- full-issue/full-dispatch costing. The live Test catalog unexpectedly retained
-- the subcontract implementation despite the earlier drop marker; source search
-- found no current callers. Drop all four obsolete entry points again.
begin;

drop function if exists public.record_production_material_usage(uuid,jsonb);
drop function if exists private.record_production_material_usage_impl(uuid,jsonb);
drop function if exists public.record_subcontract_material_usage(uuid,jsonb);
drop function if exists private.record_subcontract_material_usage_impl(uuid,jsonb);

commit;
