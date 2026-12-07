-- QA-only privilege regression. Public RPCs must reach their private implementations
-- through SECURITY DEFINER wrappers while still requiring a valid authenticated identity.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','10f47d40-6220-4e3c-9846-4402adb82c1d',true);
do $qa$
begin
 begin
  perform public.finalize_quality_inspection(gen_random_uuid(),0,0,0,null);
  raise exception 'finalize wrapper unexpectedly returned';
 exception when sqlstate 'P0002' then null;
 end;
 begin
  perform public.complete_quality_rework(gen_random_uuid(),null);
  raise exception 'complete wrapper unexpectedly returned';
 exception when sqlstate 'P0002' then null;
 end;
 begin
  perform public.record_quality_rework_materials(gen_random_uuid(),
   '[{"reference_code":"rpc-check","movement_type":"issued","product_id":"00000000-0000-0000-0000-000000000000","quantity":1,"warehouse_id":"00000000-0000-0000-0000-000000000000"}]'::jsonb);
  raise exception 'material wrapper unexpectedly returned';
 exception when sqlstate 'P0002' then null;
 end;
 begin
  perform public.add_quality_rework_cost(gen_random_uuid(),'rpc-check','RPC check',1,'EGP',1,current_date);
  raise exception 'cost wrapper unexpectedly returned';
 exception when sqlstate 'P0002' then null;
 end;
 begin
  perform public.set_quality_rework_cost_center(gen_random_uuid(),null);
  raise exception 'cost center wrapper unexpectedly returned';
 exception when sqlstate 'P0002' then null;
 end;
end $qa$;
rollback;
