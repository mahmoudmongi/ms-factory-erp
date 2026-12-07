-- Keep exposed wrappers SECURITY INVOKER. Grant authenticated users execution only on
-- the private implementations, which are SECURITY DEFINER and enforce auth.uid/branch rights.
create or replace function public.finalize_quality_inspection(
 p_inspection_id uuid,p_accepted numeric,p_rework numeric,p_scrapped numeric,p_reason text default null
) returns void language sql
set search_path=public,private,pg_temp
as $$ select private.finalize_quality_inspection_impl(p_inspection_id,p_accepted,p_rework,p_scrapped,p_reason); $$;

create or replace function public.complete_quality_rework(p_rework_order_id uuid,p_notes text default null)
returns void language sql
set search_path=public,private,pg_temp
as $$ select private.complete_quality_rework_impl(p_rework_order_id,p_notes); $$;

create or replace function public.record_quality_rework_materials(p_rework_order_id uuid,p_lines jsonb)
returns void language sql
set search_path=public,private,pg_temp
as $$ select private.record_quality_rework_materials_impl(p_rework_order_id,p_lines); $$;

create or replace function public.add_quality_rework_cost(
 p_rework_order_id uuid,p_reference text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language sql
set search_path=public,private,pg_temp
as $$ select private.add_quality_rework_cost_impl(p_rework_order_id,p_reference,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $$;

grant execute on function private.finalize_quality_inspection_impl(uuid,numeric,numeric,numeric,text),
 private.complete_quality_rework_impl(uuid,text),
 private.record_quality_rework_materials_impl(uuid,jsonb),
 private.add_quality_rework_cost_impl(uuid,text,text,numeric,text,numeric,date)
to authenticated;

revoke all on function private.finalize_quality_inspection_impl(uuid,numeric,numeric,numeric,text),
 private.complete_quality_rework_impl(uuid,text),
 private.record_quality_rework_materials_impl(uuid,jsonb),
 private.add_quality_rework_cost_impl(uuid,text,text,numeric,text,numeric,date)
from public,anon;
