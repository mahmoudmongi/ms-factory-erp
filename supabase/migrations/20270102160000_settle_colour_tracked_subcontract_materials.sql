-- Colour-tracked materials also settle after the receipt: the extra quantity has to
-- be issued under a real catalogue colour (the stock movement guard refuses a
-- colour-tracked item without one). An open plan line that carries no colour keeps
-- its history untouched and the settled quantity is opened as a colour line.
create or replace function private.settle_subcontract_job_materials_impl(
  p_job_id uuid,
  p_warehouse_id uuid,
  p_lines jsonb,
  p_reason text,
  p_settlement_date date
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_line jsonb;
  v_mat public.subcontract_job_materials%rowtype;
  v_product public.products%rowtype;
  v_product_id uuid;
  v_variant uuid;
  v_delta numeric;
  v_total_sent numeric;
  v_unit_cost numeric;
  v_given_cost numeric;
  v_factor numeric;
  v_unit_code text;
  v_source_unit text;
  v_key text;
  v_available numeric;
  v_movement_id uuid;
  v_line_id uuid;
  v_lines integer := 0;
  v_total_value numeric := 0;
  v_accepted numeric := 0;
  v_add_per_unit numeric := 0;
  v_capitalized numeric := 0;
  v_sold numeric := 0;
  v_date date;
  v_before jsonb;
  v_after jsonb;
  v_journal_fg uuid;
  v_journal_variance uuid;
  v_layer record;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null or length(trim(p_reason)) > 500 then
    raise exception 'A reason for the materials settlement is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then
    raise exception 'Settlement lines must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'No materials to settle' using errcode = '22023';
  end if;

  select * into v_job from public.subcontract_jobs where id = p_job_id for update;
  if not found then
    raise exception 'Subcontract job not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('subcontracting.manage', v_job.branch_id)
     or not private.has_permission('inventory.move', v_job.branch_id)
     or not private.has_permission('accounting.journal.post', v_job.branch_id) then
    raise exception 'You do not have permission to settle subcontract materials' using errcode = '42501';
  end if;
  if v_job.status <> 'completed' then
    raise exception 'Only a completed job needs a materials settlement; edit the plan while the job is open'
      using errcode = '22023';
  end if;
  if not exists (select 1 from public.subcontract_job_receipts where subcontract_job_id = p_job_id) then
    raise exception 'The job has no received output to revalue' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.warehouses
    where id = p_warehouse_id and branch_id = v_job.branch_id and is_active
  ) then
    raise exception 'Settlement warehouse is invalid' using errcode = '22023';
  end if;

  v_date := coalesce(p_settlement_date, current_date);

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id,
    'material_product_id', m.material_product_id,
    'variant_id', m.variant_id,
    'planned_quantity', m.planned_quantity,
    'sent_quantity', m.sent_quantity,
    'consumed_quantity', m.consumed_quantity,
    'unit_cost', m.unit_cost
  ) order by m.id), '[]'::jsonb)
  into v_before
  from public.subcontract_job_materials m
  where m.subcontract_job_id = p_job_id;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    v_line_id := null;
    v_given_cost := nullif(v_line ->> 'unit_cost', '')::numeric;

    if nullif(v_line ->> 'material_id', '') is not null then
      select * into v_mat from public.subcontract_job_materials
      where id = (v_line ->> 'material_id')::uuid and subcontract_job_id = p_job_id
      for update;
      if not found then
        raise exception 'Subcontract material line not found' using errcode = 'P0002';
      end if;
      v_total_sent := nullif(v_line ->> 'sent_quantity', '')::numeric;
      if v_total_sent is null then
        raise exception 'Each existing material needs its corrected dispatched quantity' using errcode = '22023';
      end if;
      if v_total_sent < v_mat.sent_quantity then
        raise exception 'A settlement can only increase the dispatched quantity (% is below the recorded %)',
          v_total_sent, v_mat.sent_quantity using errcode = '23514';
      end if;
      v_delta := v_total_sent - v_mat.sent_quantity;
      v_product_id := v_mat.material_product_id;
      v_variant := v_mat.variant_id;
      v_factor := coalesce(v_mat.conversion_to_base, 1);
      v_unit_code := v_mat.unit_code;
      v_source_unit := coalesce(v_mat.source_unit_code, v_mat.unit_code);
      v_line_id := v_mat.id;

      -- A colour-tracked material whose plan line carries no colour cannot take a
      -- movement without one, and the original line must stay intact, so the
      -- settlement opens a separate line for the colour of the extra quantity.
      select * into v_product from public.products where id = v_product_id;
      if coalesce(v_product.has_colors, false) and v_mat.variant_id is null then
        v_variant := nullif(v_line ->> 'variant_id', '')::uuid;
        if v_variant is null then
          raise exception 'This material tracks colours: choose the colour of the settled quantity'
            using errcode = '23514';
        end if;
        if not exists (
          select 1 from public.product_variants
          where id = v_variant and product_id = v_product_id
        ) then
          raise exception 'Material variant does not belong to its product' using errcode = '23514';
        end if;
        if exists (
          select 1 from public.subcontract_job_materials
          where subcontract_job_id = p_job_id
            and material_product_id = v_product_id
            and variant_id = v_variant
        ) then
          raise exception 'Material % already carries that colour on this job', v_product_id
            using errcode = '23514';
        end if;
        v_line_id := null;
      end if;
    else
      v_product_id := nullif(v_line ->> 'material_product_id', '')::uuid;
      if v_product_id is null then
        raise exception 'Each new material needs a product' using errcode = '22023';
      end if;
      v_variant := nullif(v_line ->> 'variant_id', '')::uuid;
      v_delta := nullif(v_line ->> 'quantity', '')::numeric;
      if v_delta is null or v_delta <= 0 then
        raise exception 'Each new material needs a positive quantity' using errcode = '22023';
      end if;
      v_factor := coalesce(nullif(v_line ->> 'conversion_to_base', '')::numeric, 1);
      if v_factor <= 0 then
        raise exception 'Material unit conversion must be positive' using errcode = '23514';
      end if;

      select * into v_product from public.products where id = v_product_id;
      if not found or v_product.organization_id <> v_job.organization_id or not v_product.is_active then
        raise exception 'Material product is inactive or unrelated' using errcode = '22023';
      end if;
      if v_product.product_kind not in ('raw_material', 'semi_finished', 'purchased_good') then
        raise exception 'Only raw, semi-finished or purchased items can be settled as materials'
          using errcode = '23514';
      end if;
      if v_variant is not null and not exists (
        select 1 from public.product_variants
        where id = v_variant and product_id = v_product_id
      ) then
        raise exception 'Material variant does not belong to its product' using errcode = '23514';
      end if;
      if coalesce(v_product.has_colors, false) and v_variant is null then
        raise exception 'This material tracks colours: choose the colour of the settled quantity'
          using errcode = '23514';
      end if;
      if exists (
        select 1 from public.subcontract_job_materials
        where subcontract_job_id = p_job_id
          and material_product_id = v_product_id
          and variant_id is not distinct from v_variant
      ) then
        raise exception 'Material % is already on this job; correct its dispatched quantity instead',
          v_product_id using errcode = '23514';
      end if;
      v_unit_code := coalesce(nullif(v_line ->> 'unit_code', ''), v_product.base_unit);
      v_source_unit := coalesce(nullif(v_line ->> 'unit_code', ''), v_product.base_unit);
      if v_given_cost is not null and v_given_cost <= 0 then
        v_given_cost := null;
      end if;
    end if;

    if v_delta <= 0 then
      continue;
    end if;

    v_key := p_warehouse_id::text || ':' || v_product_id::text || ':' || coalesce(v_variant::text, '');
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_key, 0));

    select coalesce(sum(quantity_in - quantity_out), 0)
    into v_available
    from public.stock_movements
    where warehouse_id = p_warehouse_id
      and product_id = v_product_id
      and variant_id is not distinct from v_variant;

    if v_available < v_delta then
      raise exception 'Insufficient material stock: available %, required %',
        v_available, v_delta using errcode = '23514';
    end if;

    v_unit_cost := coalesce(
      v_given_cost,
      private.fifo_unit_cost(p_warehouse_id, v_product_id, v_variant, v_delta)
    );
    if v_unit_cost is null or v_unit_cost <= 0 then
      raise exception 'A positive unit cost is required to value the settled material %',
        v_product_id using errcode = '22023';
    end if;

    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id,
      movement_date, movement_type, quantity_in, quantity_out, unit_cost,
      created_by, entered_quantity, unit_code, conversion_to_base,
      subcontract_job_id, subcontract_job_material_id
    ) values (
      v_job.organization_id, v_job.branch_id, p_warehouse_id, v_product_id, v_variant,
      v_date::timestamptz, 'subcontract_sent', 0, v_delta, v_unit_cost,
      (select auth.uid()), v_delta / v_factor, v_unit_code, v_factor,
      p_job_id, v_line_id
    ) returning id into v_movement_id;

    if v_line_id is null then
      insert into public.subcontract_job_materials(
        subcontract_job_id, material_product_id, variant_id, unit_code, source_unit_code,
        conversion_to_base, planned_quantity, sent_quantity, consumed_quantity, unit_cost
      ) values (
        p_job_id, v_product_id, v_variant, v_unit_code, v_source_unit,
        v_factor, v_delta, v_delta, v_delta, v_unit_cost
      ) returning id into v_line_id;

      update public.stock_movements set subcontract_job_material_id = v_line_id where id = v_movement_id;
    else
      update public.subcontract_job_materials
      set sent_quantity = sent_quantity + v_delta,
          consumed_quantity = consumed_quantity + v_delta,
          planned_quantity = greatest(planned_quantity, sent_quantity + v_delta),
          unit_cost = case when coalesce(unit_cost, 0) = 0 then v_unit_cost else unit_cost end
      where id = v_line_id;
    end if;

    insert into public.subcontract_job_material_transactions(
      subcontract_job_id, movement_type, product_id, variant_id, quantity, unit_code,
      entered_quantity, source_unit_code, conversion_to_base, unit_cost,
      warehouse_id, stock_movement_id, transaction_date, created_by
    ) values (
      p_job_id, 'sent', v_product_id, v_variant, v_delta, v_unit_code,
      v_delta / v_factor, v_source_unit, v_factor, v_unit_cost,
      p_warehouse_id, v_movement_id, v_date, (select auth.uid())
    );

    insert into public.subcontract_job_material_transactions(
      subcontract_job_id, movement_type, product_id, variant_id, quantity, unit_code,
      entered_quantity, source_unit_code, conversion_to_base, unit_cost,
      transaction_date, created_by
    ) values (
      p_job_id, 'consumed', v_product_id, v_variant, v_delta, v_unit_code,
      v_delta / v_factor, v_source_unit, v_factor, v_unit_cost,
      v_date, (select auth.uid())
    );

    v_total_value := v_total_value + round(v_delta * v_unit_cost, 4);
    v_lines := v_lines + 1;
  end loop;

  if v_lines = 0 then
    raise exception 'No materials to settle: every line already carries the requested quantity'
      using errcode = '22023';
  end if;

  select coalesce(sum(accepted_quantity), 0)
  into v_accepted
  from public.subcontract_job_receipts
  where subcontract_job_id = p_job_id;

  if v_accepted <= 0 then
    raise exception 'The job has no accepted output to absorb the settlement' using errcode = '22023';
  end if;

  v_add_per_unit := round(v_total_value / v_accepted, 6);

  for v_layer in
    select l.id, l.quantity_remaining
    from public.stock_cost_layers l
    where l.quantity_remaining > 0
      and l.source_movement_id in (
        select sm.id from public.stock_movements sm
        where sm.subcontract_job_id = p_job_id and sm.movement_type = 'subcontract_receipt'
      )
    for update
  loop
    update public.stock_cost_layers
    set unit_cost = unit_cost + v_add_per_unit
    where id = v_layer.id;
    v_capitalized := v_capitalized + v_layer.quantity_remaining * v_add_per_unit;
  end loop;

  v_capitalized := round(v_capitalized, 4);
  v_sold := round(v_total_value - v_capitalized, 4);

  update public.subcontract_job_receipts
  set unit_cost = unit_cost + v_add_per_unit
  where subcontract_job_id = p_job_id;

  if v_capitalized > 0 then
    v_journal_fg := private.create_manufacturing_journal(
      v_job.organization_id, v_job.branch_id, v_date,
      'Subcontract materials settlement / ' || v_job.job_number, '1320', '1310', v_capitalized
    );
  end if;

  if v_sold > 0 then
    v_journal_variance := private.create_manufacturing_journal(
      v_job.organization_id, v_job.branch_id, v_date,
      'Subcontract materials settlement variance / ' || v_job.job_number, '7350', '1310', v_sold
    );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id,
    'material_product_id', m.material_product_id,
    'variant_id', m.variant_id,
    'planned_quantity', m.planned_quantity,
    'sent_quantity', m.sent_quantity,
    'consumed_quantity', m.consumed_quantity,
    'unit_cost', m.unit_cost
  ) order by m.id), '[]'::jsonb)
  into v_after
  from public.subcontract_job_materials m
  where m.subcontract_job_id = p_job_id;

  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_job.organization_id, v_job.branch_id, (select auth.uid()),
    'subcontract_job.materials_settled', 'subcontract_jobs', p_job_id,
    jsonb_build_object('materials', v_before),
    jsonb_build_object(
      'materials', v_after,
      'reason', trim(p_reason),
      'settlement_date', v_date,
      'warehouse_id', p_warehouse_id,
      'settled_lines', v_lines,
      'total_value', v_total_value,
      'capitalized_value', v_capitalized,
      'variance_value', v_sold,
      'cost_per_unit_increase', v_add_per_unit,
      'accepted_quantity', v_accepted,
      'journal_finished_goods', v_journal_fg,
      'journal_variance', v_journal_variance
    )
  );

  return jsonb_build_object(
    'job_id', p_job_id,
    'settled_lines', v_lines,
    'total_value', v_total_value,
    'capitalized_value', v_capitalized,
    'variance_value', v_sold,
    'cost_per_unit_increase', v_add_per_unit,
    'accepted_quantity', v_accepted,
    'journal_finished_goods', v_journal_fg,
    'journal_variance', v_journal_variance,
    'warehouse_id', p_warehouse_id,
    'settlement_date', v_date
  );
end;
$function$;

revoke all on function private.settle_subcontract_job_materials_impl(uuid,uuid,jsonb,text,date)
  from public, anon;
grant execute on function private.settle_subcontract_job_materials_impl(uuid,uuid,jsonb,text,date)
  to authenticated;

create or replace function public.settle_subcontract_job_materials(
  p_job_id uuid,
  p_warehouse_id uuid,
  p_lines jsonb,
  p_reason text,
  p_settlement_date date default null
) returns jsonb
language sql
security invoker
set search_path = ''
as $function$
  select private.settle_subcontract_job_materials_impl($1, $2, $3, $4, $5);
$function$;

revoke all on function public.settle_subcontract_job_materials(uuid,uuid,jsonb,text,date) from public, anon;
grant execute on function public.settle_subcontract_job_materials(uuid,uuid,jsonb,text,date) to authenticated;
