-- Harden stock transfer posting against forged unit conversions and mismatched organization scope.
create or replace function public.post_stock_transfer(p_transfer_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_transfer public.stock_transfers%rowtype;
  v_line public.stock_transfer_lines%rowtype;
  v_source_balance numeric;
  v_unit_cost numeric;
  v_base_quantity numeric;
  v_base_unit text;
  v_lock_key text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_transfer
  from public.stock_transfers
  where id = p_transfer_id
  for update;

  if not found then
    raise exception 'Stock transfer was not found' using errcode = 'P0002';
  end if;
  if v_transfer.status not in ('draft','approved') then
    raise exception 'Only draft or approved transfers can be posted' using errcode = '22023';
  end if;
  if not private.has_permission('inventory.move', v_transfer.branch_id) then
    raise exception 'You do not have permission to post this transfer' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.branches b
    where b.id = v_transfer.branch_id and b.organization_id = v_transfer.organization_id
  ) then
    raise exception 'Transfer organization and branch do not match' using errcode = '22023';
  end if;
  if v_transfer.source_warehouse_id = v_transfer.destination_warehouse_id then
    raise exception 'Source and destination warehouses must differ' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.warehouses w
    where w.id = v_transfer.source_warehouse_id
      and w.branch_id = v_transfer.branch_id and w.is_active
  ) or not exists (
    select 1 from public.warehouses w
    where w.id = v_transfer.destination_warehouse_id
      and w.branch_id = v_transfer.branch_id and w.is_active
  ) then
    raise exception 'Both warehouses must be active and belong to the transfer branch' using errcode = '22023';
  end if;
  if not exists (select 1 from public.stock_transfer_lines l where l.transfer_id = v_transfer.id) then
    raise exception 'Transfer has no lines' using errcode = '22023';
  end if;

  for v_line in
    select * from public.stock_transfer_lines
    where transfer_id = v_transfer.id
    order by product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid), id
  loop
    if v_line.entered_quantity <= 0 or v_line.conversion_to_base <= 0 then
      raise exception 'Transfer quantities and unit conversion must be positive' using errcode = '22023';
    end if;

    select p.base_unit into v_base_unit
    from public.products p
    where p.id = v_line.product_id
      and p.organization_id = v_transfer.organization_id
      and p.is_active;

    if not found then
      raise exception 'Transfer contains an invalid or inactive product' using errcode = '22023';
    end if;

    if v_line.unit_code = v_base_unit then
      if v_line.conversion_to_base <> 1 then
        raise exception 'Base unit conversion must equal one' using errcode = '22023';
      end if;
    elsif not exists (
      select 1 from public.product_units pu
      where pu.product_id = v_line.product_id
        and pu.unit_code = v_line.unit_code
        and pu.conversion_to_base = v_line.conversion_to_base
    ) then
      raise exception 'Unit conversion is not defined for this product' using errcode = '22023';
    end if;

    if v_line.variant_id is not null and not exists (
      select 1 from public.product_variants pv
      where pv.id = v_line.variant_id and pv.product_id = v_line.product_id
    ) then
      raise exception 'Transfer variant does not belong to its product' using errcode = '22023';
    end if;

    if v_transfer.source_warehouse_id::text < v_transfer.destination_warehouse_id::text then
      v_lock_key := v_transfer.source_warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
      v_lock_key := v_transfer.destination_warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
    else
      v_lock_key := v_transfer.destination_warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
      v_lock_key := v_transfer.source_warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));
    end if;

    v_base_quantity := v_line.entered_quantity * v_line.conversion_to_base;

    select coalesce(sum(m.quantity_in - m.quantity_out),0)
      into v_source_balance
    from public.stock_movements m
    where m.warehouse_id = v_transfer.source_warehouse_id
      and m.product_id = v_line.product_id
      and m.variant_id is not distinct from v_line.variant_id;

    if v_source_balance < v_base_quantity then
      raise exception 'Insufficient stock for product %: available %, requested %',
        v_line.product_id, v_source_balance, v_base_quantity using errcode = '23514';
    end if;

    select case when coalesce(sum(m.quantity_in - m.quantity_out),0) > 0
      then greatest(0, sum(m.quantity_in*m.unit_cost - m.quantity_out*m.unit_cost)
        / sum(m.quantity_in - m.quantity_out))
      else 0 end
      into v_unit_cost
    from public.stock_movements m
    where m.warehouse_id = v_transfer.source_warehouse_id
      and m.product_id = v_line.product_id
      and m.variant_id is not distinct from v_line.variant_id;

    update public.stock_transfer_lines
      set base_quantity = v_base_quantity
    where id = v_line.id;

    insert into public.stock_movements (
      organization_id, branch_id, warehouse_id, product_id, variant_id,
      movement_date, movement_type, quantity_in, quantity_out, unit_cost,
      created_by, transfer_id, transfer_line_id, entered_quantity, unit_code, conversion_to_base
    ) values (
      v_transfer.organization_id, v_transfer.branch_id, v_transfer.source_warehouse_id,
      v_line.product_id, v_line.variant_id, v_transfer.transfer_date::timestamptz,
      'transfer_out', 0, v_base_quantity, v_unit_cost, auth.uid(),
      v_transfer.id, v_line.id, v_line.entered_quantity, v_line.unit_code, v_line.conversion_to_base
    );

    insert into public.stock_movements (
      organization_id, branch_id, warehouse_id, product_id, variant_id,
      movement_date, movement_type, quantity_in, quantity_out, unit_cost,
      created_by, transfer_id, transfer_line_id, entered_quantity, unit_code, conversion_to_base
    ) values (
      v_transfer.organization_id, v_transfer.branch_id, v_transfer.destination_warehouse_id,
      v_line.product_id, v_line.variant_id, v_transfer.transfer_date::timestamptz,
      'transfer_in', v_base_quantity, 0, v_unit_cost, auth.uid(),
      v_transfer.id, v_line.id, v_line.entered_quantity, v_line.unit_code, v_line.conversion_to_base
    );
  end loop;

  update public.stock_transfers
    set status = 'posted', approved_by = auth.uid(), posted_at = now()
  where id = v_transfer.id;
end;
$$;
