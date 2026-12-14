-- Edit a production order's material requirements (planned quantities,
-- removals of never-issued lines, and added lines) before any output is
-- received. Mirrors the edit_production_order_plan contract: reason is
-- required, production.manage permission, full before/after audit trail.
-- Guards: no edits once receipts exist; a kept line's planned quantity can
-- never drop below its issued quantity; a line with any issue cannot be
-- removed; at least one material line must remain.
create or replace function private.edit_production_order_materials_impl(
  p_order_id uuid, p_lines jsonb, p_reason text
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_order public.production_orders%rowtype;
  v_line jsonb;
  v_mat public.production_order_materials%rowtype;
  v_product public.products%rowtype;
  v_planned numeric;
  v_unit_code text;
  v_conversion numeric;
  v_before jsonb;
  v_after jsonb;
  v_seen uuid[] := '{}';
  v_remaining integer;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if nullif(trim(p_reason), '') is null or length(trim(p_reason)) > 500 then
    raise exception 'A reason for editing the production order materials is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then
    raise exception 'Material lines must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'No material changes supplied' using errcode = '22023';
  end if;
  select * into v_order from public.production_orders where id = p_order_id for update;
  if not found then raise exception 'Production order not found' using errcode = 'P0002'; end if;
  if not private.has_permission('production.manage', v_order.branch_id) then
    raise exception 'Production management permission required' using errcode = '42501';
  end if;
  if v_order.status not in ('released', 'in_progress') then
    raise exception 'Production order materials can only be edited while released or in progress' using errcode = '22023';
  end if;
  if exists (select 1 from public.production_receipts where production_order_id = p_order_id) then
    raise exception 'Production order materials cannot be edited after output is received' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id, 'material_product_id', m.material_product_id,
    'planned_quantity', m.planned_quantity, 'issued_quantity', m.issued_quantity,
    'variant_id', m.variant_id, 'unit_code', m.unit_code,
    'source_unit_code', m.source_unit_code, 'conversion_to_base', m.conversion_to_base
  ) order by m.id), '[]'::jsonb)
  into v_before
  from public.production_order_materials m where m.production_order_id = p_order_id;

  for v_line in select value from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if nullif(v_line->>'material_id', '') is not null then
      if (v_line->>'material_id')::uuid = any (v_seen) then
        raise exception 'Duplicate material line in edit payload' using errcode = '22023';
      end if;
      v_seen := v_seen || (v_line->>'material_id')::uuid;
      select * into v_mat from public.production_order_materials
      where id = (v_line->>'material_id')::uuid and production_order_id = p_order_id for update;
      if not found then raise exception 'Production material line not found' using errcode = 'P0002'; end if;
      if coalesce((v_line->>'remove')::boolean, false) then
        if v_mat.issued_quantity > 0 or v_mat.consumed_quantity > 0
           or v_mat.returned_quantity > 0 or v_mat.waste_quantity > 0 then
          raise exception 'Cannot remove material % because quantities were already issued or used', v_mat.material_product_id using errcode = '23514';
        end if;
        delete from public.production_order_materials where id = v_mat.id;
      else
        v_planned := (v_line->>'planned_quantity')::numeric;
        if v_planned is null or v_planned <= 0 then
          raise exception 'Planned quantity must be greater than zero' using errcode = '22023';
        end if;
        if v_planned < v_mat.issued_quantity - 0.000001 then
          raise exception 'Planned quantity % is below the already issued quantity % for material %',
            v_planned, v_mat.issued_quantity, v_mat.material_product_id using errcode = '23514';
        end if;
        update public.production_order_materials set planned_quantity = v_planned where id = v_mat.id;
      end if;
    else
      select * into v_product from public.products
      where id = (v_line->>'material_product_id')::uuid
        and organization_id = v_order.organization_id and is_active;
      if not found then raise exception 'Material product is inactive or unrelated' using errcode = '22023'; end if;
      if v_product.product_kind = 'finished_good' or v_product.id = v_order.product_id then
        raise exception 'Finished products cannot be added as materials to this order' using errcode = '23514';
      end if;
      if nullif(v_line->>'variant_id', '') is null and exists (
        select 1 from public.product_variants pv where pv.product_id = v_product.id
      ) then raise exception 'A variant is required for this material' using errcode = '22023'; end if;
      if nullif(v_line->>'variant_id', '') is not null and not exists (
        select 1 from public.product_variants pv
        where pv.id = (v_line->>'variant_id')::uuid and pv.product_id = v_product.id
      ) then raise exception 'Material variant does not belong to its product' using errcode = '22023'; end if;
      if exists (
        select 1 from public.production_order_materials m
        where m.production_order_id = p_order_id
          and m.material_product_id = v_product.id
          and m.variant_id is not distinct from nullif(v_line->>'variant_id', '')::uuid
      ) then raise exception 'Material % is already on this order', v_product.id using errcode = '23514'; end if;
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
      insert into public.production_order_materials(
        production_order_id, material_product_id, variant_id, unit_code,
        planned_quantity, source_unit_code, conversion_to_base
      ) values (
        p_order_id, v_product.id, nullif(v_line->>'variant_id', '')::uuid, v_product.base_unit,
        v_planned * v_conversion, v_unit_code, v_conversion
      );
    end if;
  end loop;

  select count(*) into v_remaining from public.production_order_materials where production_order_id = p_order_id;
  if v_remaining = 0 then
    raise exception 'A production order must keep at least one material line' using errcode = '23514';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id, 'material_product_id', m.material_product_id,
    'planned_quantity', m.planned_quantity, 'issued_quantity', m.issued_quantity,
    'variant_id', m.variant_id, 'unit_code', m.unit_code,
    'source_unit_code', m.source_unit_code, 'conversion_to_base', m.conversion_to_base
  ) order by m.id), '[]'::jsonb)
  into v_after
  from public.production_order_materials m where m.production_order_id = p_order_id;

  -- If the edit completes the issue (e.g. planned lowered to the issued
  -- quantity after full usage), move the order to ready_to_receive here,
  -- mirroring record_production_material_usage; otherwise it would strand
  -- in in_progress with no UI path forward.
  if v_order.status = 'in_progress'
     and not exists (select 1 from public.production_order_materials m where m.production_order_id = p_order_id
       and (m.issued_quantity <> m.consumed_quantity + m.returned_quantity + m.waste_quantity
            or m.planned_quantity > m.issued_quantity)) then
    update public.production_orders set status = 'ready_to_receive' where id = p_order_id;
  end if;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_order.organization_id, v_order.branch_id, auth.uid(), 'production_order.materials_edited', 'production_orders', p_order_id,
    jsonb_build_object('materials', v_before),
    jsonb_build_object('materials', v_after, 'reason', trim(p_reason)));
end;
$function$;

create or replace function public.edit_production_order_materials(
  p_order_id uuid, p_lines jsonb, p_reason text
) returns void
language sql security invoker set search_path = ''
as $function$ select private.edit_production_order_materials_impl($1, $2, $3); $function$;

revoke all on function private.edit_production_order_materials_impl(uuid,jsonb,text) from public, anon;
revoke all on function private.edit_production_order_materials_impl(uuid,jsonb,text) from authenticated;
grant execute on function private.edit_production_order_materials_impl(uuid,jsonb,text) to authenticated;
revoke all on function public.edit_production_order_materials(uuid,jsonb,text) from public, anon;
revoke all on function public.edit_production_order_materials(uuid,jsonb,text) from authenticated;
grant execute on function public.edit_production_order_materials(uuid,jsonb,text) to authenticated;
