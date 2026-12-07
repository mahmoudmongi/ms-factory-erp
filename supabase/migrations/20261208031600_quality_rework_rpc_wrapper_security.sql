-- Public RPC wrappers must execute the private SECURITY DEFINER implementations
-- as their owner; each implementation performs auth.uid() and branch permission checks.
create or replace function public.finalize_quality_inspection(
 p_inspection_id uuid,p_accepted numeric,p_rework numeric,p_scrapped numeric,p_reason text default null
) returns void language sql security definer
set search_path=public,private,pg_temp
as $$ select private.finalize_quality_inspection_impl(p_inspection_id,p_accepted,p_rework,p_scrapped,p_reason); $$;

create or replace function public.complete_quality_rework(p_rework_order_id uuid,p_notes text default null)
returns void language sql security definer
set search_path=public,private,pg_temp
as $$ select private.complete_quality_rework_impl(p_rework_order_id,p_notes); $$;

create or replace function public.record_quality_rework_materials(p_rework_order_id uuid,p_lines jsonb)
returns void language sql security definer
set search_path=public,private,pg_temp
as $$ select private.record_quality_rework_materials_impl(p_rework_order_id,p_lines); $$;

create or replace function public.add_quality_rework_cost(
 p_rework_order_id uuid,p_reference text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language sql security definer
set search_path=public,private,pg_temp
as $$ select private.add_quality_rework_cost_impl(p_rework_order_id,p_reference,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $$;

revoke all on function public.finalize_quality_inspection(uuid,numeric,numeric,numeric,text),
 public.complete_quality_rework(uuid,text),public.record_quality_rework_materials(uuid,jsonb),
 public.add_quality_rework_cost(uuid,text,text,numeric,text,numeric,date) from public,anon;
grant execute on function public.finalize_quality_inspection(uuid,numeric,numeric,numeric,text),
 public.complete_quality_rework(uuid,text),public.record_quality_rework_materials(uuid,jsonb),
 public.add_quality_rework_cost(uuid,text,text,numeric,text,numeric,date) to authenticated;
