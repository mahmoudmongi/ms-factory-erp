-- Restore an empty search_path for the subcontract material dispatch SECURITY DEFINER routine.
-- All application objects are schema-qualified; pg_catalog remains implicitly available.
begin;

create or replace function private.dispatch_subcontract_materials_impl(
  p_job_id uuid,
  p_warehouse_id uuid
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_job public.subcontract_jobs%rowtype;
  v_mat public.subcontract_job_materials%rowtype;
  v_qty numeric;
  v_available numeric;
  v_cost numeric;
  v_movement_id uuid;
  v_key text;
  v_factor numeric;
  v_source_unit text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_job
  from public.subcontract_jobs
  where id = p_job_id
  for update;

  if not found then
    raise exception 'Subcontract job not found' using errcode = 'P0002';
  end if;

  if not private.has_permission('subcontracting.manage', v_job.branch_id)
     or not private.has_permission('inventory.move', v_job.branch_id) then
    raise exception 'You do not have permission to dispatch subcontract materials'
      using errcode = '42501';
  end if;

  if v_job.status not in ('draft', 'in_progress') then
    raise exception 'Subcontract job is not open for dispatch' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.warehouses
    where id = p_warehouse_id
      and branch_id = v_job.branch_id
      and is_active
  ) then
    raise exception 'Dispatch warehouse is invalid' using errcode = '22023';
  end if;

  for v_mat in
    select *
    from public.subcontract_job_materials
    where subcontract_job_id = p_job_id
      and sent_quantity < planned_quantity
    for update
  loop
    v_qty := v_mat.planned_quantity - v_mat.sent_quantity;
    v_factor := coalesce(v_mat.conversion_to_base, 1);
    v_source_unit := coalesce(v_mat.source_unit_code, v_mat.unit_code);

    if v_factor <= 0 then
      raise exception 'Subcontract material conversion must be positive'
        using errcode = '23514';
    end if;

    v_key := p_warehouse_id::text || ':' || v_mat.material_product_id::text
      || ':' || coalesce(v_mat.variant_id::text, '');

    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_key, 0)
    );

    select coalesce(sum(quantity_in - quantity_out), 0)
    into v_available
    from public.stock_movements
    where warehouse_id = p_warehouse_id
      and product_id = v_mat.material_product_id
      and variant_id is not distinct from v_mat.variant_id;

    if v_available < v_qty then
      raise exception 'Insufficient subcontract material stock: available %, required %',
        v_available, v_qty using errcode = '23514';
    end if;

    v_cost := private.fifo_unit_cost(
      p_warehouse_id, v_mat.material_product_id, v_mat.variant_id, v_qty
    );

    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id,
      movement_date, movement_type, quantity_in, quantity_out, unit_cost,
      created_by, entered_quantity, unit_code, conversion_to_base,
      subcontract_job_id, subcontract_job_material_id
    ) values (
      v_job.organization_id, v_job.branch_id, p_warehouse_id,
      v_mat.material_product_id, v_mat.variant_id, now(), 'subcontract_sent',
      0, v_qty, v_cost, auth.uid(), v_qty / v_factor, v_source_unit, v_factor,
      p_job_id, v_mat.id
    ) returning id into v_movement_id;

    insert into public.subcontract_job_material_transactions(
      subcontract_job_id, movement_type, product_id, variant_id, quantity,
      unit_code, entered_quantity, source_unit_code, conversion_to_base,
      unit_cost, warehouse_id, stock_movement_id, transaction_date, created_by
    ) values (
      p_job_id, 'sent', v_mat.material_product_id, v_mat.variant_id, v_qty,
      v_mat.unit_code, v_qty / v_factor, v_source_unit, v_factor,
      v_cost, p_warehouse_id, v_movement_id, current_date, auth.uid()
    );

    update public.subcontract_job_materials
    set sent_quantity = sent_quantity + v_qty,
        unit_cost = case
          when sent_quantity + v_qty > 0
          then (sent_quantity * unit_cost + v_qty * v_cost) / (sent_quantity + v_qty)
          else v_cost
        end
    where id = v_mat.id;
  end loop;

  if not exists (
    select 1
    from public.subcontract_job_materials
    where subcontract_job_id = p_job_id
      and planned_quantity > sent_quantity
  ) then
    update public.subcontract_jobs
    set status = 'ready_to_receive',
        sent_at = coalesce(sent_at, now())
    where id = p_job_id;
  else
    update public.subcontract_jobs
    set status = 'in_progress',
        sent_at = coalesce(sent_at, now())
    where id = p_job_id;
  end if;

  insert into public.audit_log(
    organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data
  ) values (
    v_job.organization_id, v_job.branch_id, auth.uid(),
    'subcontract_materials.dispatched', 'subcontract_jobs', p_job_id,
    jsonb_build_object('warehouse_id', p_warehouse_id)
  );
end;
$function$;

alter function public.dispatch_subcontract_materials(uuid, uuid)
  set search_path = '';

-- PostgreSQL grants EXECUTE to PUBLIC on newly created functions by default.
-- Keep the private implementation callable by authenticated users through the
-- invoker wrapper, but never expose it to anon or service_role directly.
revoke all on function public.dispatch_subcontract_materials(uuid, uuid)
  from public, anon, service_role;
grant execute on function public.dispatch_subcontract_materials(uuid, uuid)
  to authenticated;
revoke all on function private.dispatch_subcontract_materials_impl(uuid, uuid)
  from public, anon, service_role;
grant execute on function private.dispatch_subcontract_materials_impl(uuid, uuid)
  to authenticated;

commit;
