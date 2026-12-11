-- Additional manufacturing costs (freight, tips, fees, ...) must remain
-- addable after output has been received, and the received share must be
-- revalued instead of stranding the whole amount in WIP:
--   * the cost entry trigger posts Dr 1310 / Cr 2210 as before;
--   * this RPC immediately clears the already-received share out of WIP:
--     Dr 1320 for accepted units, Dr 7300 for rejected units, Cr 1310;
--   * the unreceived share stays in 1310 and is picked up by the next receipt,
--     whose unit cost recomputes from all cost entries over planned quantity;
--   * received batches get their unit_cost raised by the same delta so
--     movement-based valuation matches the GL.
-- Legacy imported orders that were completed without any receipt row
-- (accepted quantity recorded on the parent only) are treated as fully
-- received for the revaluation, matching the quantities the import recorded.
--
-- The same migration restores the two completion paths the imported
-- subcontract job is missing: adding its materials after creation, and
-- completing a job that legitimately has no materials. Finally, finished
-- output receipts (internal and subcontract) are enforced into a
-- finished-goods warehouse only.

-- ---------------------------------------------------------------------------
-- Production cost after receipt
-- ---------------------------------------------------------------------------
create or replace function private.add_production_cost_after_receipt_impl(
  p_order_id uuid,p_cost_type text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
  v_order public.production_orders%rowtype;
  v_id uuid;
  v_base numeric;
  v_delta_unit numeric;
  v_accepted numeric;
  v_rejected numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_order from public.production_orders where id=p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
  if not private.has_permission('production.manage',v_order.branch_id) then
    raise exception 'You do not have permission to add production costs' using errcode='42501';
  end if;
  if v_order.status not in ('in_progress','ready_to_receive','completed') then
    raise exception 'Production costs can only be added once materials are issued' using errcode='22023';
  end if;
  if p_amount<=0 or p_exchange_rate<=0 or nullif(trim(p_cost_type),'') is null or nullif(trim(p_description),'') is null then
    raise exception 'Production cost details are invalid' using errcode='22023';
  end if;
  if coalesce(v_order.planned_quantity,0)<=0 then
    raise exception 'Production order planned quantity is invalid' using errcode='22023';
  end if;

  insert into public.production_cost_entries(production_order_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
  values(p_order_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid())
  returning id into v_id;

  select coalesce(sum(accepted_quantity),0), coalesce(sum(rejected_quantity),0)
    into v_accepted, v_rejected
    from public.production_receipts
   where production_order_id=p_order_id;

  if v_accepted=0 and v_rejected=0 and v_order.status='completed' then
    -- Legacy imported completion without receipt rows: the quantities
    -- recorded on the parent are the received share.
    v_accepted:=coalesce(v_order.produced_quantity,0);
    v_rejected:=coalesce(v_order.rejected_quantity,0);
  end if;

  if v_accepted+v_rejected>0 then
    v_base:=round(p_amount*p_exchange_rate,4);
    v_delta_unit:=v_base/v_order.planned_quantity;
    if v_accepted>0 then
      perform private.create_manufacturing_journal(v_order.organization_id,v_order.branch_id,p_cost_date,
        'Production cost revaluation / '||v_order.order_number||' / '||p_description,
        '1320','1310',round(v_accepted*v_delta_unit,4));
    end if;
    if v_rejected>0 then
      perform private.create_manufacturing_journal(v_order.organization_id,v_order.branch_id,p_cost_date,
        'Production cost revaluation (waste) / '||v_order.order_number||' / '||p_description,
        '7300','1310',round(v_rejected*v_delta_unit,4));
    end if;
    update public.production_receipts
       set unit_cost=unit_cost+v_delta_unit
     where production_order_id=p_order_id;
    update public.stock_movements
       set unit_cost=unit_cost+v_delta_unit
     where production_order_id=p_order_id and movement_type='production_receipt';
  else
    v_delta_unit:=0;
  end if;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_order.organization_id,v_order.branch_id,auth.uid(),'production.cost_after_receipt_recorded','production_orders',p_order_id,
    jsonb_build_object('cost_entry_id',v_id,'cost_type',p_cost_type,'amount',p_amount,'exchange_rate',p_exchange_rate,
      'delta_unit_cost',v_delta_unit,'accepted_received',v_accepted,'rejected_received',v_rejected));
  return v_id;
end $$;
create or replace function public.add_production_cost_after_receipt(p_order_id uuid,p_cost_type text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date)
returns uuid language sql set search_path=public,private,pg_temp as $$ select private.add_production_cost_after_receipt_impl(p_order_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $$;

-- ---------------------------------------------------------------------------
-- Subcontract cost after receipt
-- ---------------------------------------------------------------------------
create or replace function private.add_subcontract_job_cost_after_receipt_impl(
  p_job_id uuid,p_cost_type text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date
) returns uuid language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
  v_job public.subcontract_jobs%rowtype;
  v_id uuid;
  v_base numeric;
  v_delta_unit numeric;
  v_accepted numeric;
  v_rejected numeric;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'You do not have permission to add subcontract costs' using errcode='42501';
  end if;
  if v_job.status not in ('in_progress','ready_to_receive','completed') then
    raise exception 'Subcontract costs can only be added once materials are dispatched' using errcode='22023';
  end if;
  if p_amount<=0 or p_exchange_rate<=0 or nullif(trim(p_cost_type),'') is null or nullif(trim(p_description),'') is null then
    raise exception 'Subcontract cost details are invalid' using errcode='22023';
  end if;
  if coalesce(v_job.planned_quantity,0)<=0 then
    raise exception 'Subcontract job planned quantity is invalid' using errcode='22023';
  end if;

  insert into public.subcontract_job_costs(subcontract_job_id,cost_type,description,amount,currency_code,exchange_rate,cost_date,created_by)
  values(p_job_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date,auth.uid())
  returning id into v_id;
  if p_cost_type='labor' then
    update public.subcontract_jobs set labor_cost=labor_cost+(p_amount*p_exchange_rate) where id=p_job_id;
  end if;

  select coalesce(sum(accepted_quantity),0), coalesce(sum(rejected_quantity),0)
    into v_accepted, v_rejected
    from public.subcontract_job_receipts
   where subcontract_job_id=p_job_id;

  if v_accepted=0 and v_rejected=0 and v_job.status='completed' then
    -- Legacy imported completion without receipt rows.
    v_accepted:=coalesce(v_job.received_quantity,0);
    v_rejected:=0;
  end if;

  if v_accepted+v_rejected>0 then
    v_base:=round(p_amount*p_exchange_rate,4);
    v_delta_unit:=v_base/v_job.planned_quantity;
    if v_accepted>0 then
      perform private.create_manufacturing_journal(v_job.organization_id,v_job.branch_id,p_cost_date,
        'Subcontract cost revaluation / '||v_job.job_number||' / '||p_description,
        '1320','1310',round(v_accepted*v_delta_unit,4));
    end if;
    if v_rejected>0 then
      perform private.create_manufacturing_journal(v_job.organization_id,v_job.branch_id,p_cost_date,
        'Subcontract cost revaluation (waste) / '||v_job.job_number||' / '||p_description,
        '7300','1310',round(v_rejected*v_delta_unit,4));
    end if;
    update public.subcontract_job_receipts
       set unit_cost=unit_cost+v_delta_unit
     where subcontract_job_id=p_job_id;
    update public.stock_movements
       set unit_cost=unit_cost+v_delta_unit
     where subcontract_job_id=p_job_id and movement_type='subcontract_receipt';
  else
    v_delta_unit:=0;
  end if;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract.cost_after_receipt_recorded','subcontract_jobs',p_job_id,
    jsonb_build_object('cost_entry_id',v_id,'cost_type',p_cost_type,'amount',p_amount,'exchange_rate',p_exchange_rate,
      'delta_unit_cost',v_delta_unit,'accepted_received',v_accepted,'rejected_received',v_rejected));
  return v_id;
end $$;
create or replace function public.add_subcontract_job_cost_after_receipt(p_job_id uuid,p_cost_type text,p_description text,p_amount numeric,p_currency_code text,p_exchange_rate numeric,p_cost_date date)
returns uuid language sql set search_path=public,private,pg_temp as $$ select private.add_subcontract_job_cost_after_receipt_impl(p_job_id,p_cost_type,p_description,p_amount,p_currency_code,p_exchange_rate,p_cost_date); $$;

-- ---------------------------------------------------------------------------
-- Add materials to an existing subcontract job (completes imported jobs
-- whose Manager material lines never arrived). Same line validation as
-- create_subcontract_job_with_variant_impl, against the existing job.
-- ---------------------------------------------------------------------------
create or replace function private.add_subcontract_job_materials_impl(p_job_id uuid,p_materials jsonb)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare
  v_job public.subcontract_jobs%rowtype;
  v_line jsonb;
  v_material public.products%rowtype;
  v_material_variant_id uuid;
  v_unit text;
  v_factor numeric;
  v_base_quantity numeric;
  v_added integer:=0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'You do not have permission to add subcontract materials' using errcode='42501';
  end if;
  if v_job.status not in ('draft','in_progress') then
    raise exception 'Materials can only be added before output receipt' using errcode='22023';
  end if;
  if exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
    raise exception 'Materials are locked after subcontract output receipt' using errcode='22023';
  end if;
  if jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_materials,'[]'::jsonb))=0 then
    raise exception 'At least one material line is required' using errcode='22023';
  end if;

  for v_line in select value from jsonb_array_elements(p_materials) loop
    select * into v_material from public.products where id=(v_line->>'material_product_id')::uuid and organization_id=v_job.organization_id and is_active;
    if not found or v_material.id=v_job.product_id then raise exception 'Subcontract material is invalid' using errcode='22023'; end if;
    if coalesce((v_line->>'quantity')::numeric,0)<=0 then raise exception 'Planned material quantity must be positive' using errcode='22023'; end if;
    v_material_variant_id:=nullif(v_line->>'variant_id','')::uuid;
    if v_material_variant_id is not null and not exists(select 1 from public.product_variants where id=v_material_variant_id and product_id=v_material.id) then
      raise exception 'Material variant does not belong to its material product' using errcode='22023';
    end if;
    v_unit:=coalesce(nullif(v_line->>'unit_code',''),v_material.base_unit);
    if v_unit=v_material.base_unit then v_factor:=1;
    else
      select pu.conversion_to_base into v_factor from public.product_units pu where pu.product_id=v_material.id and pu.unit_code=v_unit;
      if not found or v_factor<=0 then raise exception 'Selected subcontract material unit is not configured for this product' using errcode='22023'; end if;
    end if;
    v_base_quantity:=round((v_line->>'quantity')::numeric*v_factor,6);
    insert into public.subcontract_job_materials(subcontract_job_id,material_product_id,variant_id,unit_code,planned_quantity,source_unit_code,conversion_to_base)
    values(p_job_id,v_material.id,v_material_variant_id,v_material.base_unit,v_base_quantity,v_unit,v_factor);
    v_added:=v_added+1;
  end loop;

  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_job.materials_added','subcontract_jobs',p_job_id,
    jsonb_build_object('lines_added',v_added,'status',v_job.status));
end $$;
create or replace function public.add_subcontract_job_materials(p_job_id uuid,p_materials jsonb)
returns void language sql set search_path=public,private,pg_temp as $$ select private.add_subcontract_job_materials_impl(p_job_id,p_materials); $$;

-- ---------------------------------------------------------------------------
-- Complete a subcontract job that legitimately has no materials (the
-- vacuous case of record_subcontract_material_usage_impl, made explicit
-- for imported jobs and for audit clarity).
-- ---------------------------------------------------------------------------
create or replace function private.complete_subcontract_job_without_materials_impl(p_job_id uuid)
returns void language plpgsql security definer set search_path=public,private,pg_temp as $$
declare v_job public.subcontract_jobs%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select * into v_job from public.subcontract_jobs where id=p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
  if not private.has_permission('subcontracting.manage',v_job.branch_id) then
    raise exception 'You do not have permission to complete subcontract jobs' using errcode='42501';
  end if;
  if v_job.status not in ('draft','in_progress') then
    raise exception 'Only a draft or in-progress subcontract job can be completed without materials' using errcode='22023';
  end if;
  if exists(select 1 from public.subcontract_job_materials where subcontract_job_id=p_job_id) then
    raise exception 'This subcontract job has materials; record their usage instead' using errcode='22023';
  end if;
  if exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
    raise exception 'Subcontract output has already been received' using errcode='22023';
  end if;
  update public.subcontract_jobs set status='ready_to_receive' where id=p_job_id;
  insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
  values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_job.completed_without_materials','subcontract_jobs',p_job_id,
    jsonb_build_object('status','ready_to_receive'));
end $$;
create or replace function public.complete_subcontract_job_without_materials(p_job_id uuid)
returns void language sql set search_path=public,private,pg_temp as $$ select private.complete_subcontract_job_without_materials_impl(p_job_id); $$;

-- ---------------------------------------------------------------------------
-- Finished output goes to a finished-goods warehouse only.
-- ---------------------------------------------------------------------------
create or replace function private.enforce_production_receipt_finished_goods_warehouse()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_warehouse_type text;
  v_is_active boolean;
begin
  select warehouse_type, is_active into v_warehouse_type, v_is_active
  from public.warehouses
  where id = new.warehouse_id;
  if not found or not coalesce(v_is_active,false) or v_warehouse_type is distinct from 'finished_goods' then
    raise exception 'Finished goods warehouse is invalid' using errcode='22023';
  end if;
  return new;
end;
$function$;

drop trigger if exists production_receipts_finished_goods_warehouse on public.production_receipts;
create trigger production_receipts_finished_goods_warehouse
  before insert or update of warehouse_id on public.production_receipts
  for each row execute function private.enforce_production_receipt_finished_goods_warehouse();

drop trigger if exists subcontract_receipts_finished_goods_warehouse on public.subcontract_job_receipts;
create trigger subcontract_receipts_finished_goods_warehouse
  before insert or update of warehouse_id on public.subcontract_job_receipts
  for each row execute function private.enforce_production_receipt_finished_goods_warehouse();

-- ---------------------------------------------------------------------------
-- Grants (same pattern as the existing manufacturing RPCs)
-- ---------------------------------------------------------------------------
revoke all on function private.add_production_cost_after_receipt_impl(uuid,text,text,numeric,text,numeric,date) from public,anon;
revoke all on function private.add_subcontract_job_cost_after_receipt_impl(uuid,text,text,numeric,text,numeric,date) from public,anon;
revoke all on function private.add_subcontract_job_materials_impl(uuid,jsonb) from public,anon;
revoke all on function private.complete_subcontract_job_without_materials_impl(uuid) from public,anon;
revoke all on function private.enforce_production_receipt_finished_goods_warehouse() from public,anon,authenticated;
grant execute on function private.add_production_cost_after_receipt_impl(uuid,text,text,numeric,text,numeric,date) to authenticated;
grant execute on function private.add_subcontract_job_cost_after_receipt_impl(uuid,text,text,numeric,text,numeric,date) to authenticated;
grant execute on function private.add_subcontract_job_materials_impl(uuid,jsonb) to authenticated;
grant execute on function private.complete_subcontract_job_without_materials_impl(uuid) to authenticated;

revoke all on function public.add_production_cost_after_receipt(uuid,text,text,numeric,text,numeric,date) from public,anon;
revoke all on function public.add_subcontract_job_cost_after_receipt(uuid,text,text,numeric,text,numeric,date) from public,anon;
revoke all on function public.add_subcontract_job_materials(uuid,jsonb) from public,anon;
revoke all on function public.complete_subcontract_job_without_materials(uuid) from public,anon;
grant execute on function public.add_production_cost_after_receipt(uuid,text,text,numeric,text,numeric,date) to authenticated;
grant execute on function public.add_subcontract_job_cost_after_receipt(uuid,text,text,numeric,text,numeric,date) to authenticated;
grant execute on function public.add_subcontract_job_materials(uuid,jsonb) to authenticated;
grant execute on function public.complete_subcontract_job_without_materials(uuid) to authenticated;
