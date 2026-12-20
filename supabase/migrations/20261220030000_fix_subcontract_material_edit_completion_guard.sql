-- Forward-only parity fix: retain dispatched/consumed/returned/waste quantities
-- when editing subcontract materials and only transition to ready_to_receive
-- when every sent quantity is fully accounted for. No operational rows change.
begin;

CREATE OR REPLACE FUNCTION private.edit_subcontract_job_materials_impl(p_job_id uuid, p_lines jsonb, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$


commit;
