-- Full edit of a production order's actual material consumption.
--
-- Business need: the workshop discovers the real consumption after the materials were
-- issued (55 m instead of 50, a material that was used but never planned, a line recorded
-- by mistake). Until now only the *planned* quantities could be edited, and nothing in the
-- UI ever recorded `consumed_quantity`, so the actual consumption stayed frozen at zero.
--
-- The RPC below takes ABSOLUTE targets per material line (consumed / returned / waste),
-- reconciles them with what is already issued, and posts the difference as real stock
-- movements: an extra `production_issue` when more material left the store, a
-- `production_return` when material comes back. Consumption is a classification of already
-- issued stock, so it only writes `production_material_transactions` rows.
-- Everything runs in one transaction with row locks, permission checks, a mandatory reason
-- and a before/after audit entry.

-- Consumption can be corrected downwards, so the transaction log needs reversal types.
-- They keep the shape of 'consumed'/'waste': a positive quantity meaning "this much was
-- reversed", with no stock movement of its own.
alter table public.production_material_transactions
  drop constraint if exists production_material_transactions_movement_type_check;
alter table public.production_material_transactions
  add constraint production_material_transactions_movement_type_check
  check (movement_type in ('issued', 'consumed', 'returned', 'waste', 'consumed_reversal', 'waste_reversal'));

alter table public.production_material_transactions
  drop constraint if exists production_material_transactions_check;
alter table public.production_material_transactions
  add constraint production_material_transactions_check
  check (
    (movement_type in ('issued', 'returned') and warehouse_id is not null and stock_movement_id is not null)
    or (movement_type in ('consumed', 'waste', 'consumed_reversal', 'waste_reversal') and stock_movement_id is null)
  );

create or replace function private.edit_production_material_consumption_impl(
  p_order_id uuid, p_lines jsonb, p_reason text
) returns jsonb
language plpgsql security definer set search_path = ''
as $function$
declare
  v_order public.production_orders%rowtype;
  v_line jsonb;
  v_mat public.production_order_materials%rowtype;
  v_product public.products%rowtype;
  v_before jsonb;
  v_after jsonb;
  v_seen uuid[] := '{}';
  v_consumed numeric;
  v_returned numeric;
  v_waste numeric;
  v_target numeric;
  v_extra numeric;
  v_return_delta numeric;
  v_consumed_delta numeric;
  v_waste_delta numeric;
  v_warehouse uuid;
  v_last_warehouse uuid;
  v_cost numeric;
  v_new_cost numeric;
  v_factor numeric;
  v_source_unit text;
  v_available numeric;
  v_movement_id uuid;
  v_consumed_value numeric := 0;
  v_changed integer := 0;
  v_key text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(trim(p_reason), '') is null or length(trim(p_reason)) > 500 then
    raise exception 'A reason for editing the actual consumption is required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then
    raise exception 'Consumption lines must be a JSON array' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'No consumption changes supplied' using errcode = '22023';
  end if;

  select * into v_order from public.production_orders where id = p_order_id for update;
  if not found then
    raise exception 'Production order not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('production.manage', v_order.branch_id)
     or not private.has_permission('inventory.move', v_order.branch_id) then
    raise exception 'You do not have permission to record production material usage' using errcode = '42501';
  end if;
  if v_order.status not in ('released', 'in_progress', 'ready_to_receive') then
    raise exception 'Actual consumption can only be edited while the order is released, in progress or ready to receive' using errcode = '22023';
  end if;
  -- Once output is received the cost is capitalised into the receipt journal; correcting
  -- consumption afterwards would silently disagree with a posted entry.
  if exists (select 1 from public.production_receipts where production_order_id = p_order_id) then
    raise exception 'Material usage is locked after production output is received' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id,
    'material_product_id', m.material_product_id,
    'variant_id', m.variant_id,
    'issued_quantity', m.issued_quantity,
    'consumed_quantity', m.consumed_quantity,
    'returned_quantity', m.returned_quantity,
    'waste_quantity', m.waste_quantity,
    'unit_cost', m.unit_cost
  ) order by m.id), '[]'::jsonb)
  into v_before
  from public.production_order_materials m
  where m.production_order_id = p_order_id;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_consumed := coalesce((v_line->>'consumed_quantity')::numeric, 0);
    v_returned := coalesce((v_line->>'returned_quantity')::numeric, 0);
    v_waste := coalesce((v_line->>'waste_quantity')::numeric, 0);
    if v_consumed < 0 or v_returned < 0 or v_waste < 0 then
      raise exception 'Consumed, returned and waste quantities cannot be negative' using errcode = '22023';
    end if;
    v_target := v_consumed + v_returned + v_waste;
    v_warehouse := nullif(v_line->>'warehouse_id', '')::uuid;

    if nullif(v_line->>'material_id', '') is not null then
      if (v_line->>'material_id')::uuid = any (v_seen) then
        raise exception 'Duplicate material line in the consumption payload' using errcode = '22023';
      end if;
      v_seen := v_seen || (v_line->>'material_id')::uuid;

      select * into v_mat from public.production_order_materials
      where id = (v_line->>'material_id')::uuid and production_order_id = p_order_id
      for update;
      if not found then
        raise exception 'Production material line not found' using errcode = 'P0002';
      end if;

      if coalesce((v_line->>'remove')::boolean, false) then
        if exists (select 1 from public.production_material_transactions t
                   where t.production_order_material_id = v_mat.id) then
          raise exception 'Material % already has issue or consumption history; set its consumption to zero and return the balance instead of removing it',
            v_mat.material_product_id using errcode = '23514';
        end if;
        delete from public.production_order_materials where id = v_mat.id;
        v_changed := v_changed + 1;
        continue;
      end if;

      v_factor := coalesce(v_mat.conversion_to_base, 1);
      v_source_unit := coalesce(v_mat.source_unit_code, v_mat.unit_code);
      if v_factor <= 0 then
        raise exception 'Production material conversion must be positive' using errcode = '23514';
      end if;

      select t.warehouse_id into v_last_warehouse
      from public.production_material_transactions t
      where t.production_order_material_id = v_mat.id and t.movement_type = 'issued'
      order by t.created_at desc
      limit 1;

      -- More material left the store than was issued: post the extra issue first.
      v_extra := v_target - v_mat.issued_quantity;
      if v_extra > 0.0000001 then
        v_warehouse := coalesce(v_warehouse, v_last_warehouse);
        if v_warehouse is null
           or not exists (select 1 from public.warehouses w
                          where w.id = v_warehouse and w.branch_id = v_order.branch_id and w.is_active) then
          raise exception 'Choose a valid issue warehouse for the extra material %', v_mat.material_product_id using errcode = '22023';
        end if;
        v_key := v_warehouse::text || ':' || v_mat.material_product_id::text || ':' || coalesce(v_mat.variant_id::text, '');
        perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
        select coalesce(sum(quantity_in - quantity_out), 0) into v_available
        from public.stock_movements
        where warehouse_id = v_warehouse and product_id = v_mat.material_product_id
          and variant_id is not distinct from v_mat.variant_id;
        if v_available < v_extra then
          raise exception 'Insufficient stock for production material %: available %, required %',
            v_mat.material_product_id, v_available, v_extra using errcode = '23514';
        end if;
        v_cost := private.fifo_unit_cost(v_warehouse, v_mat.material_product_id, v_mat.variant_id, v_extra);
        insert into public.stock_movements(
          organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
          quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base,
          production_order_id, production_order_material_id
        ) values (
          v_order.organization_id, v_order.branch_id, v_warehouse, v_mat.material_product_id, v_mat.variant_id, now(), 'production_issue',
          0, v_extra, v_cost, auth.uid(), v_extra / v_factor, v_source_unit, v_factor,
          p_order_id, v_mat.id
        ) returning id into v_movement_id;
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          warehouse_id, stock_movement_id, transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'issued', v_mat.material_product_id, v_mat.variant_id,
          v_extra, v_mat.unit_code, v_extra / v_factor, v_source_unit, v_factor, v_cost,
          v_warehouse, v_movement_id, current_date, auth.uid()
        );
        v_new_cost := case
          when v_mat.issued_quantity > 0
            then (v_mat.unit_cost * v_mat.issued_quantity + v_cost * v_extra) / (v_mat.issued_quantity + v_extra)
          else v_cost
        end;
        update public.production_order_materials
        set issued_quantity = v_mat.issued_quantity + v_extra, unit_cost = v_new_cost
        where id = v_mat.id
        returning * into v_mat;
      end if;

      -- Material came back to the store.
      v_return_delta := v_returned - v_mat.returned_quantity;
      if v_return_delta > 0.0000001 then
        v_warehouse := coalesce(v_warehouse, v_last_warehouse);
        if v_warehouse is null
           or not exists (select 1 from public.warehouses w
                          where w.id = v_warehouse and w.branch_id = v_order.branch_id and w.is_active) then
          raise exception 'Choose a valid return warehouse for material %', v_mat.material_product_id using errcode = '22023';
        end if;
        insert into public.stock_movements(
          organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
          quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base,
          production_order_id, production_order_material_id
        ) values (
          v_order.organization_id, v_order.branch_id, v_warehouse, v_mat.material_product_id, v_mat.variant_id, now(), 'production_return',
          v_return_delta, 0, v_mat.unit_cost, auth.uid(), v_return_delta / v_factor, v_source_unit, v_factor,
          p_order_id, v_mat.id
        ) returning id into v_movement_id;
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          warehouse_id, stock_movement_id, transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'returned', v_mat.material_product_id, v_mat.variant_id,
          v_return_delta, v_mat.unit_code, v_return_delta / v_factor, v_source_unit, v_factor, v_mat.unit_cost,
          v_warehouse, v_movement_id, current_date, auth.uid()
        );
      elsif v_return_delta < -0.0000001 then
        -- A return is being cancelled: the material goes back out of the store.
        v_warehouse := coalesce(v_warehouse, v_last_warehouse);
        if v_warehouse is null
           or not exists (select 1 from public.warehouses w
                          where w.id = v_warehouse and w.branch_id = v_order.branch_id and w.is_active) then
          raise exception 'Choose a valid issue warehouse to cancel the return of material %', v_mat.material_product_id using errcode = '22023';
        end if;
        v_key := v_warehouse::text || ':' || v_mat.material_product_id::text || ':' || coalesce(v_mat.variant_id::text, '');
        perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
        select coalesce(sum(quantity_in - quantity_out), 0) into v_available
        from public.stock_movements
        where warehouse_id = v_warehouse and product_id = v_mat.material_product_id
          and variant_id is not distinct from v_mat.variant_id;
        if v_available < -v_return_delta then
          raise exception 'Insufficient stock to cancel the return of material %: available %, required %',
            v_mat.material_product_id, v_available, -v_return_delta using errcode = '23514';
        end if;
        insert into public.stock_movements(
          organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
          quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base,
          production_order_id, production_order_material_id
        ) values (
          v_order.organization_id, v_order.branch_id, v_warehouse, v_mat.material_product_id, v_mat.variant_id, now(), 'production_issue',
          0, -v_return_delta, v_mat.unit_cost, auth.uid(), (-v_return_delta) / v_factor, v_source_unit, v_factor,
          p_order_id, v_mat.id
        ) returning id into v_movement_id;
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          warehouse_id, stock_movement_id, transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'issued', v_mat.material_product_id, v_mat.variant_id,
          -v_return_delta, v_mat.unit_code, (-v_return_delta) / v_factor, v_source_unit, v_factor, v_mat.unit_cost,
          v_warehouse, v_movement_id, current_date, auth.uid()
        );
      end if;

      v_consumed_delta := v_consumed - v_mat.consumed_quantity;
      if v_consumed_delta > 0.0000001 then
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'consumed', v_mat.material_product_id, v_mat.variant_id,
          v_consumed_delta, v_mat.unit_code, v_consumed_delta / v_factor, v_source_unit, v_factor, v_mat.unit_cost,
          current_date, auth.uid()
        );
      elsif v_consumed_delta < -0.0000001 then
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'consumed_reversal', v_mat.material_product_id, v_mat.variant_id,
          -v_consumed_delta, v_mat.unit_code, (-v_consumed_delta) / v_factor, v_source_unit, v_factor, v_mat.unit_cost,
          current_date, auth.uid()
        );
      end if;

      v_waste_delta := v_waste - v_mat.waste_quantity;
      if v_waste_delta > 0.0000001 then
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'waste', v_mat.material_product_id, v_mat.variant_id,
          v_waste_delta, v_mat.unit_code, v_waste_delta / v_factor, v_source_unit, v_factor, v_mat.unit_cost,
          current_date, auth.uid()
        );
      elsif v_waste_delta < -0.0000001 then
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'waste_reversal', v_mat.material_product_id, v_mat.variant_id,
          -v_waste_delta, v_mat.unit_code, (-v_waste_delta) / v_factor, v_source_unit, v_factor, v_mat.unit_cost,
          current_date, auth.uid()
        );
      end if;

      update public.production_order_materials
      set consumed_quantity = v_consumed,
          returned_quantity = v_returned,
          waste_quantity = v_waste,
          unit_cost = coalesce(nullif(v_line->>'unit_cost', '')::numeric, unit_cost),
          planned_quantity = greatest(planned_quantity, v_target)
      where id = v_mat.id;
      v_changed := v_changed + 1;
    else
      -- A material that was used but never planned: create the line and issue it.
      if v_target <= 0.0000001 then
        raise exception 'A new consumed material needs a positive quantity' using errcode = '22023';
      end if;
      select * into v_product from public.products
      where id = (v_line->>'material_product_id')::uuid
        and organization_id = v_order.organization_id and is_active;
      if not found then
        raise exception 'Material product is inactive or unrelated' using errcode = '22023';
      end if;
      if v_product.product_kind = 'finished_good' or v_product.id = v_order.product_id then
        raise exception 'Finished products cannot be added as materials to this order' using errcode = '23514';
      end if;
      if v_warehouse is null
         or not exists (select 1 from public.warehouses w
                        where w.id = v_warehouse and w.branch_id = v_order.branch_id and w.is_active) then
        raise exception 'Choose a valid issue warehouse for the new material %', v_product.id using errcode = '22023';
      end if;
      v_factor := coalesce(nullif(v_line->>'conversion_to_base', '')::numeric, 1);
      if v_factor <= 0 then
        raise exception 'Material conversion must be positive' using errcode = '23514';
      end if;
      v_source_unit := coalesce(nullif(v_line->>'unit_code', ''), v_product.base_unit);

      v_key := v_warehouse::text || ':' || v_product.id::text || ':' || coalesce(nullif(v_line->>'variant_id', ''), '');
      perform pg_advisory_xact_lock(hashtextextended(v_key, 0));
      select coalesce(sum(quantity_in - quantity_out), 0) into v_available
      from public.stock_movements
      where warehouse_id = v_warehouse and product_id = v_product.id
        and variant_id is not distinct from nullif(v_line->>'variant_id', '')::uuid;
      if v_available < v_target then
        raise exception 'Insufficient stock for the new material %: available %, required %',
          v_product.id, v_available, v_target using errcode = '23514';
      end if;
      v_cost := private.fifo_unit_cost(v_warehouse, v_product.id, nullif(v_line->>'variant_id', '')::uuid, v_target);

      insert into public.production_order_materials(
        production_order_id, material_product_id, variant_id, unit_code, planned_quantity,
        issued_quantity, consumed_quantity, returned_quantity, waste_quantity, unit_cost,
        source_unit_code, conversion_to_base
      ) values (
        p_order_id, v_product.id, nullif(v_line->>'variant_id', '')::uuid, v_product.base_unit, v_target,
        v_target, v_consumed, v_returned, v_waste, v_cost,
        v_source_unit, v_factor
      ) returning * into v_mat;

      insert into public.stock_movements(
        organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
        quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base,
        production_order_id, production_order_material_id
      ) values (
        v_order.organization_id, v_order.branch_id, v_warehouse, v_product.id, v_mat.variant_id, now(), 'production_issue',
        0, v_target, v_cost, auth.uid(), v_target / v_factor, v_source_unit, v_factor,
        p_order_id, v_mat.id
      ) returning id into v_movement_id;
      insert into public.production_material_transactions(
        production_order_id, production_order_material_id, movement_type, product_id, variant_id,
        quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
        warehouse_id, stock_movement_id, transaction_date, created_by
      ) values (
        p_order_id, v_mat.id, 'issued', v_product.id, v_mat.variant_id,
        v_target, v_mat.unit_code, v_target / v_factor, v_source_unit, v_factor, v_cost,
        v_warehouse, v_movement_id, current_date, auth.uid()
      );
      if v_consumed > 0 then
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'consumed', v_product.id, v_mat.variant_id,
          v_consumed, v_mat.unit_code, v_consumed / v_factor, v_source_unit, v_factor, v_cost,
          current_date, auth.uid()
        );
      end if;
      if v_waste > 0 then
        insert into public.production_material_transactions(
          production_order_id, production_order_material_id, movement_type, product_id, variant_id,
          quantity, unit_code, entered_quantity, source_unit_code, conversion_to_base, unit_cost,
          transaction_date, created_by
        ) values (
          p_order_id, v_mat.id, 'waste', v_product.id, v_mat.variant_id,
          v_waste, v_mat.unit_code, v_waste / v_factor, v_source_unit, v_factor, v_cost,
          current_date, auth.uid()
        );
      end if;
      v_changed := v_changed + 1;
    end if;
  end loop;

  if v_changed = 0 then
    raise exception 'No material line was changed' using errcode = '22023';
  end if;

  -- The order is ready to receive once every material is fully issued and classified.
  if not exists (
    select 1 from public.production_order_materials m
    where m.production_order_id = p_order_id
      and (m.planned_quantity > m.issued_quantity + 0.000001
           or abs(m.issued_quantity - (m.consumed_quantity + m.returned_quantity + m.waste_quantity)) > 0.000001)
  ) then
    update public.production_orders set status = 'ready_to_receive'
    where id = p_order_id and status in ('released', 'in_progress');
  elsif v_order.status = 'released' then
    update public.production_orders set status = 'in_progress' where id = p_order_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'material_id', m.id,
    'material_product_id', m.material_product_id,
    'variant_id', m.variant_id,
    'issued_quantity', m.issued_quantity,
    'consumed_quantity', m.consumed_quantity,
    'returned_quantity', m.returned_quantity,
    'waste_quantity', m.waste_quantity,
    'unit_cost', m.unit_cost
  ) order by m.id), '[]'::jsonb)
  into v_after
  from public.production_order_materials m
  where m.production_order_id = p_order_id;

  select coalesce(sum(m.consumed_quantity * m.unit_cost), 0) into v_consumed_value
  from public.production_order_materials m where m.production_order_id = p_order_id;

  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_order.organization_id, v_order.branch_id, auth.uid(),
    'production_materials.consumption_edited', 'production_orders', p_order_id,
    jsonb_build_object('materials', v_before),
    jsonb_build_object('materials', v_after, 'reason', trim(p_reason), 'consumed_value', v_consumed_value)
  );

  return jsonb_build_object(
    'materials', v_after,
    'consumed_value', v_consumed_value,
    'changed_lines', v_changed
  );
end;
$function$;

create or replace function public.edit_production_material_consumption(
  p_order_id uuid, p_lines jsonb, p_reason text
) returns jsonb
language sql security invoker set search_path = ''
as $function$
  select private.edit_production_material_consumption_impl($1, $2, $3);
$function$;

revoke all on function private.edit_production_material_consumption_impl(uuid, jsonb, text) from public, anon;
revoke all on function private.edit_production_material_consumption_impl(uuid, jsonb, text) from authenticated;
grant execute on function private.edit_production_material_consumption_impl(uuid, jsonb, text) to authenticated;
revoke all on function public.edit_production_material_consumption(uuid, jsonb, text) from public, anon;
revoke all on function public.edit_production_material_consumption(uuid, jsonb, text) from authenticated;
grant execute on function public.edit_production_material_consumption(uuid, jsonb, text) to authenticated;
