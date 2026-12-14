-- Edit a subcontract job's material requirements (planned quantities,
-- removals of never-dispatched lines, added lines) before any output is
-- received. Mirror of edit_production_order_materials with subcontract
-- vocabulary: sent_quantity is the dispatched-to-contractor quantity, the
-- editable statuses are draft/in_progress (jobs carry materials from
-- creation), and jobs may legitimately end with zero material lines.
-- Also guards record_subcontract_material_usage_impl against flipping a
-- job to ready_to_receive while planned quantities remain undispatched
-- (same trap fixed for production in 20261214141000).
create or replace function private.edit_subcontract_job_materials_impl(
  p_job_id uuid, p_lines jsonb, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_line jsonb;
  v_mat public.subcontract_job_materials%rowtype;
  v_product public.products%rowtype;
  v_planned numeric;
  v_unit_code text;
  v_conversion numeric;
  v_before jsonb;
  v_after jsonb;
  v_seen uuid[] := '{}';
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null or length(trim(p_reason)) > 500 then
    raise exception 'A reason for editing the subcontract materials is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then
    raise exception 'Material lines must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'No material changes supplied' using errcode = '22023';
  end if;
  select * into v_job from public.subcontract_jobs where id = p_job_id for update;
  if not found then raise exception 'Subcontract job not found' using errcode = 'P0002'; end if;
  if not private.has_permission('subcontracting.manage', v_job.branch_id) then
    raise exception 'Subcontracting management permission required' using errcode = '42501';
  end if;
  if v_job.status not in ('draft', 'in_progress') then
    raise exception 'Subcontract materials can only be edited while the job is draft or in progress' using errcode = '22023';
  end if;
  if exists (select 1 from public.subcontract_job_receipts where subcontract_job_id = p_job_id) then
    raise exception 'Subcontract materials cannot be edited after output is received' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id, 'material_product_id', m.material_product_id,
    'planned_quantity', m.planned_quantity, 'sent_quantity', m.sent_quantity,
    'variant_id', m.variant_id, 'unit_code', m.unit_code,
    'source_unit_code', m.source_unit_code, 'conversion_to_base', m.conversion_to_base
  ) order by m.id), '[]'::jsonb)
  into v_before
  from public.subcontract_job_materials m where m.subcontract_job_id = p_job_id;

  for v_line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if nullif(v_line->>'material_id', '') is not null then
      if (v_line->>'material_id')::uuid = any (v_seen) then
        raise exception 'Duplicate material line in edit payload' using errcode = '22023';
      end if;
      v_seen := v_seen || (v_line->>'material_id')::uuid;
      select * into v_mat from public.subcontract_job_materials
      where id = (v_line->>'material_id')::uuid and subcontract_job_id = p_job_id for update;
      if not found then raise exception 'Subcontract material line not found' using errcode = 'P0002'; end if;
      if coalesce((v_line->>'remove')::boolean, false) then
        if v_mat.sent_quantity > 0 or v_mat.consumed_quantity > 0
           or v_mat.returned_quantity > 0 or v_mat.waste_quantity > 0 then
          raise exception 'Cannot remove material % because quantities were already dispatched or used', v_mat.material_product_id using errcode = '23514';
        end if;
        delete from public.subcontract_job_materials where id = v_mat.id;
      else
        v_planned := (v_line->>'planned_quantity')::numeric;
        if v_planned is null or v_planned <= 0 then
          raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
        end if;
        if v_planned < v_mat.sent_quantity - 0.000001 then
          raise exception 'Planned quantity % is below the already dispatched quantity % for material %',
            v_planned, v_mat.sent_quantity, v_mat.material_product_id using errcode = '23514';
        end if;
        update public.subcontract_job_materials set planned_quantity = v_planned where id = v_mat.id;
      end if;
    else
      select * into v_product from public.products
      where id = (v_line->>'material_product_id')::uuid
        and organization_id = v_job.organization_id and is_active;
      if not found then raise exception 'Material product is inactive or unrelated' using errcode = '22023'; end if;
      if v_product.product_kind = 'finished_good' or v_product.id = v_job.product_id then
        raise exception 'Finished products cannot be added as materials to this job' using errcode = '23514';
      end if;
      if nullif(v_line->>'variant_id', '') is null and exists (
        select 1 from public.product_variants pv where pv.product_id = v_product.id
      ) then raise exception 'A variant is required for this material' using errcode = '22023'; end if;
      if nullif(v_line->>'variant_id', '') is not null and not exists (
        select 1 from public.product_variants pv
        where pv.id = (v_line->>'variant_id')::uuid and pv.product_id = v_product.id
      ) then raise exception 'Material variant does not belong to its product' using errcode = '22023'; end if;
      if exists (
        select 1 from public.subcontract_job_materials m
        where m.subcontract_job_id = p_job_id
          and m.material_product_id = v_product.id
          and m.variant_id is not distinct from nullif(v_line->>'variant_id', '')::uuid
      ) then raise exception 'Material % is already on this job', v_product.id using errcode = '23514'; end if;
      v_unit_code := coalesce(nullif(trim(v_line->>'unit_code'), ''), v_product.base_unit);
      v_conversion := coalesce(nullif(v_line->>'conversion_to_base', '')::numeric, 1);
      if v_conversion <= 0 or v_unit_code is null then
        raise exception 'Material unit conversion is invalid' using errcode = '22023';
      end if;
      if v_unit_code = v_product.base_unit then
        if v_conversion <> 1 then raise exception 'Base unit conversion must equal one' using errcode = '22023'; end if;
      elsif not exists (
        select 1 from public.product_units pu
        where pu.product_id = v_product.id and pu.unit_code = v_unit_code
          and pu.conversion_to_base = v_conversion
      ) then raise exception 'Selected unit is not configured for this material' using errcode = '22023';
      end if;
      v_planned := (v_line->>'planned_quantity')::numeric;
      if v_planned is null or v_planned <= 0 then
        raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
      end if;
      insert into public.subcontract_job_materials(
        subcontract_job_id, material_product_id, variant_id, unit_code,
        planned_quantity, source_unit_code, conversion_to_base
      ) values (
        p_job_id, v_product.id, nullif(v_line->>'variant_id', '')::uuid, v_product.base_unit,
        v_planned * v_conversion, v_unit_code, v_conversion
      );
    end if;
  end loop;

  -- If the edit completes the dispatch plan (e.g. planned lowered to the
  -- dispatched quantity after full usage), move the job to ready_to_receive
  -- here, mirroring record_subcontract_material_usage; otherwise it would
  -- strand in in_progress with no UI path forward.
  if v_job.status = 'in_progress'
     and not exists (select 1 from public.subcontract_job_materials m where m.subcontract_job_id = p_job_id
       and (m.sent_quantity <> m.consumed_quantity + m.returned_quantity + m.waste_quantity
            or m.planned_quantity > m.sent_quantity)) then
    update public.subcontract_jobs set status = 'ready_to_receive' where id = p_job_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id, 'material_product_id', m.material_product_id,
    'planned_quantity', m.planned_quantity, 'sent_quantity', m.sent_quantity,
    'variant_id', m.variant_id, 'unit_code', m.unit_code,
    'source_unit_code', m.source_unit_code, 'conversion_to_base', m.conversion_to_base
  ) order by m.id), '[]'::jsonb)
  into v_after
  from public.subcontract_job_materials m where m.subcontract_job_id = p_job_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_job.organization_id, v_job.branch_id, auth.uid(), 'subcontract_job.materials_edited', 'subcontract_jobs', p_job_id,
    jsonb_build_object('materials', v_before),
    jsonb_build_object('materials', v_after, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_subcontract_job_materials(
  p_job_id uuid, p_lines jsonb, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_subcontract_job_materials_impl($1, $2, $3); $function$;

revoke all on function private.edit_subcontract_job_materials_impl(uuid,jsonb,text) from public, anon;
revoke all on function private.edit_subcontract_job_materials_impl(uuid,jsonb,text) from authenticated;
grant execute on function private.edit_subcontract_job_materials_impl(uuid,jsonb,text) to authenticated;
revoke all on function public.edit_subcontract_job_materials(uuid,jsonb,text) from public, anon;
revoke all on function public.edit_subcontract_job_materials(uuid,jsonb,text) from authenticated;
grant execute on function public.edit_subcontract_job_materials(uuid,jsonb,text) to authenticated;

-- Usage may only complete a job whose dispatch plan is fully sent; mirrors
-- the production guard from 20261214141000.
create or replace function private.record_subcontract_material_usage_impl(p_job_id uuid,p_lines jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare v_job public.subcontract_jobs%rowtype;v_line jsonb;v_mat public.subcontract_job_materials%rowtype;
 v_consumed numeric;v_returned numeric;v_waste numeric;v_wh uuid;v_movement_id uuid;v_factor numeric;v_source_unit text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_job from public.subcontract_jobs where id=p_job_id for update;
 if not found then raise exception 'Subcontract job not found' using errcode='P0002'; end if;
 if not private.has_permission('subcontracting.manage',v_job.branch_id) or not private.has_permission('inventory.move',v_job.branch_id) then
  raise exception 'You do not have permission to record subcontract material usage' using errcode='42501'; end if;
 if v_job.status not in ('in_progress','ready_to_receive') or exists(select 1 from public.subcontract_job_receipts where subcontract_job_id=p_job_id) then
  raise exception 'Material usage is locked after subcontract output receipt' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
  select * into v_mat from public.subcontract_job_materials where id=(v_line->>'material_id')::uuid and subcontract_job_id=p_job_id for update;
  if not found then raise exception 'Subcontract material line not found' using errcode='P0002'; end if;
  v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Subcontract material conversion must be positive' using errcode='23514'; end if;
  v_consumed:=coalesce((v_line->>'consumed_quantity')::numeric,0);v_returned:=coalesce((v_line->>'returned_quantity')::numeric,0);v_waste:=coalesce((v_line->>'waste_quantity')::numeric,0);
  if v_consumed<0 or v_returned<0 or v_waste<0 or v_consumed+v_returned+v_waste<=0
   or v_consumed+v_returned+v_waste>v_mat.sent_quantity-v_mat.consumed_quantity-v_mat.returned_quantity-v_mat.waste_quantity then
   raise exception 'Subcontract material usage exceeds dispatched quantity' using errcode='23514'; end if;
  if v_returned>0 then
   v_wh:=nullif(v_line->>'warehouse_id','')::uuid;
   if v_wh is null or not exists(select 1 from public.warehouses where id=v_wh and branch_id=v_job.branch_id and is_active) then
    raise exception 'A valid return warehouse is required' using errcode='22023'; end if;
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,subcontract_job_id,subcontract_job_material_id)
   values(v_job.organization_id,v_job.branch_id,v_wh,v_mat.material_product_id,v_mat.variant_id,now(),'subcontract_return',
    v_returned,0,v_mat.unit_cost,auth.uid(),v_returned/v_factor,v_source_unit,v_factor,p_job_id,v_mat.id) returning id into v_movement_id;
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_job_id,'returned',v_mat.material_product_id,v_mat.variant_id,v_returned,v_mat.unit_code,v_returned/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,v_wh,v_movement_id,current_date,auth.uid());
  end if;
  if v_consumed>0 then
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,transaction_date,created_by)
   values(p_job_id,'consumed',v_mat.material_product_id,v_mat.variant_id,v_consumed,v_mat.unit_code,v_consumed/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  if v_waste>0 then
   insert into public.subcontract_job_material_transactions(subcontract_job_id,movement_type,product_id,variant_id,quantity,unit_code,
    entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_job_id,'waste',v_mat.material_product_id,v_mat.variant_id,v_waste,v_mat.unit_code,v_waste/v_factor,v_source_unit,v_factor,
    v_mat.unit_cost,current_date,auth.uid());
  end if;
  update public.subcontract_job_materials set consumed_quantity=consumed_quantity+v_consumed,
   returned_quantity=returned_quantity+v_returned,waste_quantity=waste_quantity+v_waste where id=v_mat.id;
 end loop;
 if not exists(select 1 from public.subcontract_job_materials where subcontract_job_id=p_job_id
  and sent_quantity<>consumed_quantity+returned_quantity+waste_quantity)
  and not exists(select 1 from public.subcontract_job_materials where subcontract_job_id=p_job_id
  and planned_quantity>sent_quantity) then
  update public.subcontract_jobs set status='ready_to_receive' where id=p_job_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_job.organization_id,v_job.branch_id,auth.uid(),'subcontract_materials.reconciled','subcontract_jobs',p_job_id,jsonb_build_object('status','updated'));
end $$;
