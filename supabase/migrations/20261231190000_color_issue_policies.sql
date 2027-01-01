-- Colour issue policies: an item keeps its stock split per colour, but the operator is not
-- forced to pick a colour on every movement.
--
--   required   the movement cannot be saved without a colour (default for tracked items)
--   optional   a colour may be given; when it is left empty the item's strategy allocates it
--   automatic  no colour is asked for; the strategy always allocates
--
-- Strategies: oldest colour first (fifo), proportional to each colour balance, or one default
-- colour. The policy is set per movement context (sales, production issue, transfer, return,
-- other) with an organisation default and an optional per-item override.
--
-- Nothing here changes costing: every allocation is written as ordinary stock movements that
-- carry a real colour variant, so FIFO layers, valuation and journals behave exactly as before.

create table if not exists public.color_issue_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  product_id uuid references public.products(id) on delete cascade,
  context text not null check (context in ('sales','production_issue','transfer','return','other')),
  mode text not null check (mode in ('required','optional','automatic')),
  strategy text not null default 'fifo' check (strategy in ('fifo','proportional','default_color')),
  default_color_id uuid references public.colors(id) on delete restrict,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  constraint color_issue_policies_default_colour check (strategy <> 'default_color' or default_color_id is not null)
);

create unique index if not exists color_issue_policies_scope_idx
  on public.color_issue_policies (organization_id, context, coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where is_active;
create index if not exists color_issue_policies_product_idx
  on public.color_issue_policies (product_id, context);

alter table public.color_issue_policies enable row level security;

drop policy if exists color_issue_policies_select on public.color_issue_policies;
create policy color_issue_policies_select on public.color_issue_policies for select to authenticated
  using (private.has_org_permission(array['inventory.view'], organization_id));

revoke all on public.color_issue_policies from public, anon, authenticated;
grant select on public.color_issue_policies to authenticated;

-- ------------------------------------------------------------- effective policy for a movement
create or replace function private.color_issue_policy(
  p_organization_id uuid,
  p_product_id uuid,
  p_context text
) returns table (mode text, strategy text, default_color_id uuid, source text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.color_issue_policies%rowtype;
  v_tracked boolean;
begin
  if p_context is null or p_context not in ('sales','production_issue','transfer','return','other') then
    raise exception 'Unknown colour policy context' using errcode = '22023';
  end if;

  if p_product_id is not null then
    select * into v_row from public.color_issue_policies p
    where p.is_active and p.organization_id = p_organization_id
      and p.context = p_context and p.product_id = p_product_id;
    if found then
      return query select v_row.mode, v_row.strategy, v_row.default_color_id, 'item'::text;
      return;
    end if;
  end if;

  select * into v_row from public.color_issue_policies p
  where p.is_active and p.organization_id = p_organization_id
    and p.context = p_context and p.product_id is null;
  if found then
    return query select v_row.mode, v_row.strategy, v_row.default_color_id, 'default'::text;
    return;
  end if;

  select coalesce(has_colors, false) into v_tracked from public.products where id = p_product_id;
  if coalesce(v_tracked, false) then
    -- Tracked items start strict: nobody may move stock without saying which colour left.
    return query select 'required'::text, 'fifo'::text, null::uuid, 'fallback'::text;
  else
    return query select 'optional'::text, 'fifo'::text, null::uuid, 'not_tracked'::text;
  end if;
end $$;

-- ------------------------------------------------------------------ balances available per colour
create or replace function private.color_issue_available(
  p_warehouse_id uuid,
  p_product_id uuid
) returns table (variant_id uuid, color_id uuid, quantity numeric, first_in timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select sm.variant_id,
         pv.color_id,
         sum(sm.quantity_in - sm.quantity_out) as quantity,
         min(case when sm.quantity_in > 0 then sm.movement_date end) as first_in
  from public.stock_movements sm
  left join public.product_variants pv on pv.id = sm.variant_id
  where sm.warehouse_id = p_warehouse_id and sm.product_id = p_product_id
  group by sm.variant_id, pv.color_id
  having sum(sm.quantity_in - sm.quantity_out) > 0
  order by 4 nulls last, 2 nulls last;
$$;

-- -------------------------------------------------------- allocate a quantity across colours
-- Returns one row per colour the quantity is taken from. Raises when the item needs a colour and
-- none was given, or when the colours together do not hold enough. Locking is the caller's job.
create or replace function private.allocate_color_quantity(
  p_warehouse_id uuid,
  p_product_id uuid,
  p_quantity numeric,
  p_context text,
  p_variant_id uuid default null
) returns table (variant_id uuid, color_id uuid, quantity numeric)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_policy record;
  v_total numeric;
  v_left numeric;
  v_row record;
  v_allocated numeric := 0;
  v_ratio numeric;
  v_residue numeric;
  v_loop integer := 0;
  v_variants uuid[] := '{}'::uuid[];
  v_colors uuid[] := '{}'::uuid[];
  v_qtys numeric[] := '{}'::numeric[];
  v_avail numeric[] := '{}'::numeric[];
  v_index integer;
  v_step numeric;
  i integer;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be greater than zero' using errcode = '22023';
  end if;
  select * into v_product from public.products where id = p_product_id;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;

  -- An explicit colour is always honoured, whatever the policy says.
  if p_variant_id is not null then
    if not exists (
      select 1 from public.product_variants pv
      where pv.id = p_variant_id and pv.product_id = p_product_id
    ) then
      raise exception 'The chosen colour does not belong to this item' using errcode = '23514';
    end if;
    select coalesce(sum(sm.quantity_in - sm.quantity_out), 0) into v_total
    from public.stock_movements sm
    where sm.warehouse_id = p_warehouse_id and sm.product_id = p_product_id
      and sm.variant_id = p_variant_id;
    if v_total < p_quantity then
      raise exception 'Insufficient stock for the chosen colour: available %, required %', v_total, p_quantity
        using errcode = '23514';
    end if;
    return query select p_variant_id, pv.color_id, p_quantity
      from public.product_variants pv where pv.id = p_variant_id;
    return;
  end if;

  if not coalesce(v_product.has_colors, false) then
    -- Untracked item: a single movement with no colour, exactly as before.
    select coalesce(sum(sm.quantity_in - sm.quantity_out), 0) into v_total
    from public.stock_movements sm
    where sm.warehouse_id = p_warehouse_id and sm.product_id = p_product_id;
    if v_total < p_quantity then
      raise exception 'Insufficient stock for production material %: available %, required %',
        p_product_id, v_total, p_quantity using errcode = '23514';
    end if;
    return query select null::uuid, null::uuid, p_quantity;
    return;
  end if;

  select * into v_policy from private.color_issue_policy(v_product.organization_id, p_product_id, p_context);

  if v_policy.mode = 'required' then
    raise exception 'This item needs a colour for this movement' using errcode = '22023';
  end if;

  select coalesce(sum(a.quantity), 0) into v_total
  from private.color_issue_available(p_warehouse_id, p_product_id) a;
  if v_total < p_quantity then
    raise exception 'Insufficient stock across colours: available %, required %', v_total, p_quantity
      using errcode = '23514';
  end if;
  if v_total <= 0 then
    raise exception 'No colour holds a balance for this item in this warehouse' using errcode = '23514';
  end if;

  if v_policy.strategy = 'default_color' then
    select a.variant_id, a.quantity into v_row
    from private.color_issue_available(p_warehouse_id, p_product_id) a
    where a.color_id = v_policy.default_color_id;
    if v_row.variant_id is null then
      raise exception 'The default colour holds no balance in this warehouse' using errcode = '23514';
    end if;
    -- A default colour never quietly borrows from another colour.
    if v_row.quantity < p_quantity then
      raise exception 'The default colour holds %, which is less than the requested %', v_row.quantity, p_quantity
        using errcode = '23514';
    end if;
    return query select v_row.variant_id, v_policy.default_color_id, p_quantity;
    return;
  end if;

  if v_policy.strategy = 'proportional' then
    for v_row in
      select a.variant_id, a.color_id, a.quantity, a.first_in
      from private.color_issue_available(p_warehouse_id, p_product_id) a
      order by a.first_in nulls last, a.color_id nulls last
    loop
      v_variants := v_variants || v_row.variant_id;
      v_colors := v_colors || v_row.color_id;
      v_avail := v_avail || v_row.quantity;
      v_qtys := v_qtys || least(v_row.quantity, round(p_quantity * v_row.quantity / v_total, 4));
    end loop;

    select coalesce(sum(q), 0) into v_allocated from unnest(v_qtys) q;
    v_residue := round(p_quantity - v_allocated, 4);

    -- Spread any rounding residue so the shares add up to the requested quantity exactly.
    while abs(v_residue) > 0.00005 loop
      v_index := null;
      if v_residue > 0 then
        for i in 1 .. coalesce(array_length(v_qtys, 1), 0) loop
          continue when v_avail[i] - v_qtys[i] <= 0.00005;
          if v_index is null or (v_avail[i] - v_qtys[i]) > (v_avail[v_index] - v_qtys[v_index]) then
            v_index := i;
          end if;
        end loop;
        exit when v_index is null;
        v_step := least(v_residue, v_avail[v_index] - v_qtys[v_index]);
        v_qtys[v_index] := v_qtys[v_index] + v_step;
        v_residue := round(v_residue - v_step, 4);
      else
        for i in 1 .. coalesce(array_length(v_qtys, 1), 0) loop
          continue when v_qtys[i] <= 0.00005;
          if v_index is null or v_qtys[i] > v_qtys[v_index] then
            v_index := i;
          end if;
        end loop;
        exit when v_index is null;
        v_step := least(-v_residue, v_qtys[v_index]);
        v_qtys[v_index] := v_qtys[v_index] - v_step;
        v_residue := round(v_residue + v_step, 4);
      end if;
    end loop;
    if abs(v_residue) > 0.00005 then
      raise exception 'Could not allocate the whole quantity across colours' using errcode = '23514';
    end if;

    for i in 1 .. coalesce(array_length(v_qtys, 1), 0) loop
      if v_qtys[i] > 0.00005 then
        variant_id := v_variants[i]; color_id := v_colors[i]; quantity := v_qtys[i];
        return next;
      end if;
    end loop;
    return;
  end if;

  -- fifo: oldest colour balance first, then the next oldest.
  v_left := p_quantity;
  for v_row in
    select a.variant_id, a.color_id, a.quantity, coalesce(a.first_in, 'infinity'::timestamptz) as first_in
    from private.color_issue_available(p_warehouse_id, p_product_id) a
    order by coalesce(a.first_in, 'infinity'::timestamptz), a.color_id nulls last
  loop
    exit when v_left <= 0.00005;
    v_ratio := least(v_left, v_row.quantity);
    if v_ratio > 0 then
      variant_id := v_row.variant_id; color_id := v_row.color_id; quantity := v_ratio;
      return next;
      v_left := v_left - v_ratio;
    end if;
    v_loop := v_loop + 1;
    if v_loop > 1000 then raise exception 'Colour allocation did not converge' using errcode = '54000'; end if;
  end loop;
  if v_left > 0.00005 then
    raise exception 'Could not allocate the whole quantity across colours' using errcode = '23514';
  end if;
end $$;

-- --------------------------------------------------------------- read-only preview for the UI
create or replace function public.preview_color_allocation(
  p_warehouse_id uuid,
  p_product_id uuid,
  p_quantity numeric,
  p_context text default 'sales',
  p_variant_id uuid default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_policy record;
  v_lines jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_product from public.products where id = p_product_id;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if not private.has_org_permission(array['inventory.view'], v_product.organization_id) then
    raise exception 'You do not have permission to preview colour allocation' using errcode = '42501';
  end if;

  select * into v_policy from private.color_issue_policy(v_product.organization_id, p_product_id, p_context);

  if p_quantity is null or p_quantity <= 0 then
    return jsonb_build_object('mode', v_policy.mode, 'strategy', v_policy.strategy, 'lines', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'variant_id', a.variant_id,
           'color_id', a.color_id,
           'color_name_ar', c.name_ar,
           'color_name_en', c.name_en,
           'hex_code', c.hex_code,
           'quantity', a.quantity
         ) order by c.name_ar), '[]'::jsonb)
    into v_lines
  from private.allocate_color_quantity(p_warehouse_id, p_product_id, p_quantity, p_context, p_variant_id) a
  left join public.colors c on c.id = a.color_id;

  return jsonb_build_object('mode', v_policy.mode, 'strategy', v_policy.strategy, 'lines', v_lines);
exception
  when others then
    return jsonb_build_object('mode', v_policy.mode, 'strategy', v_policy.strategy, 'lines', '[]'::jsonb,
                              'error', sqlerrm, 'sqlstate', sqlstate);
end $$;

-- ------------------------------------------------------------------ create / update a policy
create or replace function private.set_color_issue_policy_impl(
  p_organization_id uuid,
  p_context text,
  p_mode text,
  p_strategy text default 'fifo',
  p_product_id uuid default null,
  p_default_color_id uuid default null,
  p_is_active boolean default true
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_organization_id uuid;
  v_id uuid;
  v_before jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  v_organization_id := p_organization_id;
  if v_organization_id is null then
    raise exception 'Organization is required' using errcode = '22023';
  end if;
  if p_product_id is not null and not exists (
    select 1 from public.products p where p.id = p_product_id and p.organization_id = v_organization_id
  ) then
    raise exception 'The item belongs to another organization' using errcode = '23514';
  end if;
  if not private.has_org_permission(array['colors.manage','products.manage'], v_organization_id) then
    raise exception 'You do not have permission to change colour policies' using errcode = '42501';
  end if;
  if p_default_color_id is not null and not exists (
    select 1 from public.colors c where c.id = p_default_color_id and c.organization_id = v_organization_id
  ) then
    raise exception 'The default colour belongs to another organization' using errcode = '23514';
  end if;

  select to_jsonb(p) into v_before from public.color_issue_policies p
  where p.organization_id = v_organization_id and p.context = p_context
    and p.product_id is not distinct from p_product_id and p.is_active;

  if v_before is not null and not p_is_active then
    update public.color_issue_policies
    set is_active = false, updated_at = now(), updated_by = (select auth.uid())
    where organization_id = v_organization_id and context = p_context
      and product_id is not distinct from p_product_id and is_active
    returning id into v_id;
  else
    insert into public.color_issue_policies(
      organization_id, product_id, context, mode, strategy, default_color_id, is_active, created_by, updated_by
    ) values (
      v_organization_id, p_product_id, p_context, p_mode, p_strategy,
      case when p_strategy = 'default_color' then p_default_color_id else null end,
      coalesce(p_is_active, true), (select auth.uid()), (select auth.uid())
    )
    on conflict (organization_id, context, coalesce(product_id, '00000000-0000-0000-0000-000000000000'::uuid))
      where is_active
    do update set mode = excluded.mode, strategy = excluded.strategy,
      default_color_id = excluded.default_color_id, is_active = excluded.is_active,
      updated_at = now(), updated_by = (select auth.uid())
    returning id into v_id;
  end if;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_organization_id, (select auth.uid()), 'colors.issue_policy_saved', 'color_issue_policies', v_id,
    v_before,
    jsonb_build_object('context', p_context, 'mode', p_mode, 'strategy', p_strategy,
      'product_id', p_product_id, 'default_color_id', p_default_color_id, 'is_active', coalesce(p_is_active, true)));
  return v_id;
end $$;

create or replace function public.set_color_issue_policy(
  p_organization_id uuid,
  p_context text,
  p_mode text,
  p_strategy text default 'fifo',
  p_product_id uuid default null,
  p_default_color_id uuid default null,
  p_is_active boolean default true
) returns uuid
language sql
set search_path = ''
as $$ select private.set_color_issue_policy_impl(p_organization_id, p_context, p_mode, p_strategy, p_product_id, p_default_color_id, p_is_active); $$;

revoke all on function private.set_color_issue_policy_impl(uuid,text,text,text,uuid,uuid,boolean) from public, anon;
revoke all on function public.set_color_issue_policy(uuid,text,text,text,uuid,uuid,boolean) from public, anon;
revoke all on function public.preview_color_allocation(uuid,uuid,numeric,text,uuid) from public, anon;
grant execute on function private.set_color_issue_policy_impl(uuid,text,text,text,uuid,uuid,boolean) to authenticated;
grant execute on function public.set_color_issue_policy(uuid,text,text,text,uuid,uuid,boolean) to authenticated;
grant execute on function public.preview_color_allocation(uuid,uuid,numeric,text,uuid) to authenticated;

-- ------------------------------------------- production material issue honours the colour policy
-- Full-issue costing and planned-remainder checks stay exactly as they were; the only change is
-- that a material line with no colour is expanded into one movement per colour the policy picks.
create or replace function private.issue_production_materials_selected_impl(p_order_id uuid,p_warehouse_id uuid,p_lines jsonb)
returns void language plpgsql security definer set search_path='' as $function$
declare v_order public.production_orders%rowtype;v_mat public.production_order_materials%rowtype;v_line jsonb;
 v_qty numeric;v_cost numeric;v_movement_id uuid;v_factor numeric;v_source_unit text;v_line_count integer:=0;
 v_split record;v_split_any boolean;v_cost_total numeric;v_base_qty numeric;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into v_order from public.production_orders where id=p_order_id for update;
 if not found then raise exception 'Production order not found' using errcode='P0002'; end if;
 if not private.has_permission('production.manage',v_order.branch_id) or not private.has_permission('inventory.move',v_order.branch_id) then
  raise exception 'You do not have permission to issue production materials' using errcode='42501'; end if;
 if v_order.status not in ('released','in_progress') then raise exception 'Production order is not ready for material issue' using errcode='22023'; end if;
 if not exists(select 1 from public.warehouses w where w.id=p_warehouse_id and w.branch_id=v_order.branch_id and w.is_active) then
  raise exception 'Issue warehouse is invalid for this branch' using errcode='22023'; end if;
 for v_line in select value from jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) loop
  v_qty:=coalesce((v_line->>'quantity')::numeric,0);
  if v_qty<=0 then raise exception 'Issue quantity must be greater than zero' using errcode='22023'; end if;
  select * into v_mat from public.production_order_materials
   where id=(v_line->>'material_id')::uuid and production_order_id=p_order_id for update;
  if not found then raise exception 'Production material line not found' using errcode='P0002'; end if;
  if v_qty>v_mat.planned_quantity-v_mat.issued_quantity then
   raise exception 'Issue quantity exceeds the remaining requirement for material %',v_mat.material_product_id using errcode='23514'; end if;
  v_factor:=coalesce(v_mat.conversion_to_base,1);v_source_unit:=coalesce(v_mat.source_unit_code,v_mat.unit_code);
  if v_factor<=0 then raise exception 'Production material conversion must be positive' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_warehouse_id::text||':'||v_mat.material_product_id::text,0));
  v_split_any:=false;v_cost_total:=0;
  for v_split in
   select * from private.allocate_color_quantity(p_warehouse_id,v_mat.material_product_id,v_qty,'production_issue',v_mat.variant_id)
  loop
   v_split_any:=true;
   v_base_qty:=v_split.quantity;
   v_cost:=private.fifo_unit_cost(p_warehouse_id,v_mat.material_product_id,v_split.variant_id,v_base_qty);
   insert into public.stock_movements(organization_id,branch_id,warehouse_id,product_id,variant_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,created_by,entered_quantity,unit_code,conversion_to_base,production_order_id,production_order_material_id)
   values(v_order.organization_id,v_order.branch_id,p_warehouse_id,v_mat.material_product_id,v_split.variant_id,now(),'production_issue',
    0,v_base_qty,v_cost,auth.uid(),v_base_qty/v_factor,v_source_unit,v_factor,p_order_id,v_mat.id) returning id into v_movement_id;
   insert into public.production_material_transactions(production_order_id,production_order_material_id,movement_type,product_id,variant_id,
    quantity,unit_code,entered_quantity,source_unit_code,conversion_to_base,unit_cost,warehouse_id,stock_movement_id,transaction_date,created_by)
   values(p_order_id,v_mat.id,'issued',v_mat.material_product_id,v_split.variant_id,v_base_qty,v_mat.unit_code,v_base_qty/v_factor,v_source_unit,v_factor,
    v_cost,p_warehouse_id,v_movement_id,current_date,auth.uid());
   v_cost_total:=v_cost_total+v_base_qty*v_cost;
  end loop;
  if not v_split_any then raise exception 'Colour allocation produced no lines for material %',v_mat.material_product_id using errcode='23514'; end if;
  update public.production_order_materials set issued_quantity=issued_quantity+v_qty,
   unit_cost=case when issued_quantity+v_qty>0 then (issued_quantity*unit_cost+v_cost_total)/(issued_quantity+v_qty) else v_cost_total/v_qty end
   where id=v_mat.id;
  v_line_count:=v_line_count+1;
 end loop;
 if v_line_count=0 then raise exception 'Select at least one material line to issue' using errcode='22023'; end if;
 if not exists(select 1 from public.production_order_materials where production_order_id=p_order_id and planned_quantity>issued_quantity) then
  update public.production_orders set status='ready_to_receive' where id=p_order_id;
 else
  update public.production_orders set status='in_progress' where id=p_order_id;
 end if;
 insert into public.audit_log(organization_id,branch_id,actor_id,action,entity_type,entity_id,after_data)
 values(v_order.organization_id,v_order.branch_id,auth.uid(),'production_materials.issued','production_orders',p_order_id,
 jsonb_build_object('warehouse_id',p_warehouse_id,'lines',v_line_count));
end $function$;

revoke all on function private.issue_production_materials_selected_impl(uuid,uuid,jsonb) from public, anon;
grant execute on function private.issue_production_materials_selected_impl(uuid,uuid,jsonb) to authenticated;

-- The three helpers above are internal to the definer functions that own the posting rules, so
-- nobody calls them directly: no role needs EXECUTE (definer bodies run as the owner).
revoke all on function private.color_issue_policy(uuid,uuid,text) from public, anon, authenticated;
revoke all on function private.color_issue_available(uuid,uuid) from public, anon, authenticated;
revoke all on function private.allocate_color_quantity(uuid,uuid,numeric,text,uuid) from public, anon, authenticated;
