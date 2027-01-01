-- Colour workflow completion: link/unlink an item colour, purchase without a colour,
-- atomic multi-item allocation import, and a sturdier reversal audit.
--
--  * An item keeps ONE record. A colour is a dimension of that record (a product variant), so
--    "removing a colour" only unlinks it: blocked while any balance remains, soft-deactivated
--    when history references it, deleted only when nothing ever referenced it. The central
--    catalogue entry is never touched, so the colour can be linked again at any time.
--  * Purchases may be posted without a colour. The receipt lands in the unclassified bucket and
--    is reclassified later by the allocation RPC; the movement trigger now asks the item's colour
--    policy (new 'purchase' context, optional by default) instead of refusing outright.
--  * A file import is one transaction: every row is validated first, then all allocations are
--    posted together, so a bad row at the bottom rolls the whole file back.
--  * Reversal records the balance of every colour before and after, so the audit trail explains
--    exactly what moved.

-- ------------------------------------------------------------------ soft link state on a variant
alter table public.product_variants
  add column if not exists is_active boolean not null default true;

create index if not exists product_variants_active_color_idx
  on public.product_variants(product_id, color_id) where color_id is not null and is_active;

comment on column public.product_variants.is_active is
  'False when the item colour was unlinked but history still references it. Hidden from new selections, kept in every report.';

-- ------------------------------------------------------------------ purchase colour context
alter table public.color_issue_policies drop constraint if exists color_issue_policies_context_check;
alter table public.color_issue_policies
  add constraint color_issue_policies_context_check
  check (context in ('purchase','sales','production_issue','transfer','return','other'));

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
  if p_context is null or p_context not in ('purchase','sales','production_issue','transfer','return','other') then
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
    -- A purchase is where an item's colours are often still unknown: the receipt is allowed to
    -- arrive unclassified and be split later from the allocation screen. Every issue leaves the
    -- warehouse by colour, so those contexts stay strict until the item says otherwise.
    if p_context = 'purchase' then
      return query select 'optional'::text, 'fifo'::text, null::uuid, 'fallback'::text;
    end if;
    return query select 'required'::text, 'fifo'::text, null::uuid, 'fallback'::text;
  else
    return query select 'optional'::text, 'fifo'::text, null::uuid, 'not_tracked'::text;
  end if;
end $$;

-- ------------------------------------------------------- colour required on a movement by policy
-- Purchase receipts may stay unclassified, everything else follows the item's policy for that
-- context. The opening/allocation reclassification is written only by the allocation RPC and keeps
-- its unclassified leg by definition.
create or replace function private.enforce_color_tracked_movement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_context text;
  v_mode text;
  v_color_id uuid;
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if new.movement_type = 'color_allocation' then
    return new;
  end if;

  select * into v_product from public.products p where p.id = new.product_id;
  if not coalesce(v_product.has_colors, false) then
    return new;
  end if;

  if new.variant_id is not null then
    select pv.color_id into v_color_id
    from public.product_variants pv
    where pv.id = new.variant_id and pv.product_id = new.product_id;
    if v_color_id is null then
      raise exception 'The chosen variant has no catalogue colour; link the colour first' using errcode = '23514';
    end if;
    return new;
  end if;

  v_context := case
    when new.movement_type in ('purchase_invoice','purchase_receipt','purchase_return') then 'purchase'
    when new.movement_type in ('sales_issue','sales_delivery') then 'sales'
    when new.movement_type in ('sales_return','purchase_return_issue') then 'return'
    when new.movement_type in ('production_issue','production_consumption','subcontract_sent','subcontract_issue') then 'production_issue'
    when new.movement_type in ('transfer_in','transfer_out') then 'transfer'
    else 'other'
  end;

  select mode into v_mode from private.color_issue_policy(v_product.organization_id, new.product_id, v_context);
  if coalesce(v_mode, 'required') = 'required' then
    raise exception 'This item tracks colours: choose the colour of this movement' using errcode = '23514';
  end if;
  return new;
end $$;

revoke all on function private.enforce_color_tracked_movement() from public, anon, authenticated;

-- ------------------------------------------------------------- colour usage behind one item
-- What still references this item colour. Used by the unlink guard so the reason shown to the
-- operator is the real blocker, never a guess.
create or replace function private.product_color_usage(
  p_product_id uuid,
  p_color_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_balances jsonb := '[]'::jsonb;
  v_movements bigint := 0;
  v_layers bigint := 0;
  v_orders bigint := 0;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'warehouse_id', b.warehouse_id,
           'warehouse', b.warehouse_name,
           'quantity', b.quantity) order by b.quantity desc), '[]'::jsonb)
  into v_balances
  from (
    select sm.warehouse_id, w.name_ar as warehouse_name, sum(sm.quantity_in - sm.quantity_out) as quantity
    from public.stock_movements sm
    join public.product_variants pv on pv.id = sm.variant_id
    join public.warehouses w on w.id = sm.warehouse_id
    where sm.product_id = p_product_id and pv.color_id = p_color_id
    group by sm.warehouse_id, w.name_ar
    having abs(sum(sm.quantity_in - sm.quantity_out)) > 0.00005
  ) b;

  select count(*) into v_movements
  from public.stock_movements sm
  join public.product_variants pv on pv.id = sm.variant_id
  where sm.product_id = p_product_id and pv.color_id = p_color_id;

  select count(*) into v_layers
  from public.stock_cost_layers l
  join public.product_variants pv on pv.id = l.variant_id
  where pv.product_id = p_product_id and pv.color_id = p_color_id and l.quantity_remaining > 0;

  select count(*) into v_orders
  from public.production_orders po
  join public.product_variants pv on pv.id = po.variant_id
  where pv.product_id = p_product_id and pv.color_id = p_color_id
    and po.status not in ('closed','cancelled');

  return jsonb_build_object(
    'balances', v_balances,
    'movements', v_movements,
    'cost_layers', v_layers,
    'open_orders', v_orders);
end $$;

-- ------------------------------------------------------------------- unlink one item colour
create or replace function private.unlink_product_color_impl(
  p_product_id uuid,
  p_color_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_color public.colors%rowtype;
  v_usage jsonb;
  v_variant record;
  v_removed int := 0;
  v_deactivated int := 0;
  v_remaining int := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;
  if not private.has_org_permission(array['colors.manage','products.manage'], v_product.organization_id) then
    raise exception 'Colour management permission required' using errcode = '42501';
  end if;
  select * into v_color from public.colors where id = p_color_id;
  if not found then
    raise exception 'Colour not found' using errcode = 'P0002';
  end if;

  v_usage := private.product_color_usage(p_product_id, p_color_id);

  if jsonb_array_length(v_usage->'balances') > 0 then
    raise exception 'This colour still holds stock for the item; move it out before unlinking'
      using errcode = '23514',
      detail = v_usage::text;
  end if;
  if (v_usage->>'cost_layers')::int > 0 then
    raise exception 'This colour still has FIFO cost layers; reverse the allocation that created them first'
      using errcode = '23514',
      detail = v_usage::text;
  end if;
  if (v_usage->>'open_orders')::int > 0 then
    raise exception 'An open production order still uses this colour'
      using errcode = '23514',
      detail = v_usage::text;
  end if;

  for v_variant in
    select id from public.product_variants
    where product_id = p_product_id and color_id = p_color_id
    order by size_code nulls first
    for update
  loop
    if (v_usage->>'movements')::bigint > 0 then
      -- History exists: keep the row so every old movement, report and cost layer keeps its colour.
      update public.product_variants set is_active = false where id = v_variant.id and is_active;
      v_deactivated := v_deactivated + case when found then 1 else 0 end;
    else
      begin
        delete from public.product_variants where id = v_variant.id;
        v_removed := v_removed + 1;
      exception when foreign_key_violation then
        -- A document line still points at the variant: deactivate instead of breaking it.
        update public.product_variants set is_active = false where id = v_variant.id;
        v_deactivated := v_deactivated + 1;
      end;
    end if;
  end loop;

  select count(*) into v_remaining
  from public.product_variants
  where product_id = p_product_id and color_id is not null and is_active;

  -- Tracking survives while any colour (active or historical) still describes this item's stock,
  -- so per-colour reporting stays meaningful; it is only switched off for an item with no colour
  -- left at all.
  if v_remaining = 0 and not exists (
    select 1 from public.product_variants
    where product_id = p_product_id and color_id is not null
  ) and not exists (
    select 1
    from public.stock_movements sm
    join public.product_variants pv on pv.id = sm.variant_id
    where sm.product_id = p_product_id and pv.color_id is not null
  ) then
    update public.products set has_colors = false where id = p_product_id and has_colors;
  end if;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_product.organization_id, (select auth.uid()), 'colors.item_unlinked', 'products', p_product_id,
    jsonb_build_object('color_id', p_color_id, 'color_name', v_color.name_ar, 'active_colours_before', (
      select count(*) from public.product_variants where product_id = p_product_id and color_id is not null and is_active)),
    jsonb_build_object('removed_variants', v_removed, 'deactivated_variants', v_deactivated,
      'remaining_active_colours', v_remaining, 'usage', v_usage));

  return jsonb_build_object(
    'color_id', p_color_id,
    'removed_variants', v_removed,
    'deactivated_variants', v_deactivated,
    'remaining_active_colours', v_remaining,
    'usage', v_usage);
end $$;

create or replace function public.unlink_product_color(p_product_id uuid, p_color_id uuid)
returns jsonb
language sql
set search_path = ''
as $$ select private.unlink_product_color_impl(p_product_id, p_color_id); $$;

-- --------------------------------------------------------------------- link one item colour
create or replace function private.link_product_color_impl(
  p_product_id uuid,
  p_color_id uuid
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_variant_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;
  if v_product.product_kind = 'service' then
    raise exception 'A service is not stocked, so it cannot track colours' using errcode = '22023';
  end if;

  -- Reuses the existing variant when the colour was unlinked before, so the item keeps one row
  -- per colour and the old movements reconnect to the same history.
  v_variant_id := private.ensure_product_color_variant_impl(p_product_id, p_color_id, null);
  update public.product_variants set is_active = true where id = v_variant_id and not is_active;
  update public.products set has_colors = true where id = p_product_id and not has_colors;

  insert into public.audit_log(organization_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_product.organization_id, (select auth.uid()), 'colors.item_linked_again', 'product_variants', v_variant_id,
    jsonb_build_object('product_id', p_product_id, 'color_id', p_color_id));
  return v_variant_id;
end $$;

create or replace function public.link_product_color(p_product_id uuid, p_color_id uuid)
returns uuid
language sql
set search_path = ''
as $$ select private.link_product_color_impl(p_product_id, p_color_id); $$;

-- ------------------------------------------------------------ atomic allocation file import
-- Rows: [{sku|product_id, warehouse_id|warehouse_code, color_id|color_name, quantity}]
-- Every row is validated before anything is written, then each (warehouse, item) group is posted
-- through the same posted-allocation RPC. One call, one transaction: a failure anywhere leaves
-- the warehouse exactly as it was.
create or replace function private.import_stock_color_allocations_impl(
  p_rows jsonb,
  p_notes text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_count int := 0;
  v_group record;
  v_allocation_id uuid;
  v_ids uuid[] := '{}'::uuid[];
  v_posted_qty numeric := 0;
  v_unclassified numeric;
  v_remaining numeric;
  v_org uuid;
  v_product uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no rows to allocate' using errcode = '22023';
  end if;

  create temporary table if not exists pg_temp.color_import_rows (
    ord int primary key,
    product_id uuid not null,
    warehouse_id uuid not null,
    color_id uuid not null,
    quantity numeric not null
  ) on commit drop;
  delete from pg_temp.color_import_rows;

  for v_row in
    select t.ord,
           nullif(btrim(coalesce(t.row->>'product_id', '')), '') as product_id_text,
           nullif(btrim(coalesce(t.row->>'sku', '')), '') as sku,
           nullif(btrim(coalesce(t.row->>'warehouse_id', '')), '') as warehouse_id_text,
           nullif(btrim(coalesce(t.row->>'warehouse_code', '')), '') as warehouse_code,
           nullif(btrim(coalesce(t.row->>'warehouse_name', '')), '') as warehouse_name,
           nullif(btrim(coalesce(t.row->>'color_id', '')), '') as color_id_text,
           nullif(btrim(coalesce(t.row->>'color_name', '')), '') as color_name,
           coalesce(t.row->>'quantity', '') as quantity_text
    from jsonb_array_elements(p_rows) with ordinality as t(row, ord)
  loop
    v_count := v_count + 1;
    if (v_row.quantity_text !~ '^-?[0-9]+(\.[0-9]+)?$') then
      raise exception 'Row %: the quantity is not a number', v_row.ord using errcode = '22023';
    end if;
    if (v_row.quantity_text)::numeric <= 0 then
      raise exception 'Row %: the quantity must be positive', v_row.ord using errcode = '22023';
    end if;

    select p.id, p.organization_id into v_product, v_org
    from public.products p
    where (v_row.product_id_text is not null and p.id::text = v_row.product_id_text)
       or (v_row.product_id_text is null and v_row.sku is not null and lower(p.sku) = lower(v_row.sku))
    limit 1;
    if v_product is null then
      raise exception 'Row %: item % was not found', v_row.ord, coalesce(v_row.sku, v_row.product_id_text, '')
        using errcode = 'P0002';
    end if;
    if not private.has_org_permission(array['colors.manage','products.manage'], v_org) then
      raise exception 'Row %: you cannot allocate this item', v_row.ord using errcode = '42501';
    end if;

    insert into pg_temp.color_import_rows(ord, product_id, warehouse_id, color_id, quantity)
    select v_row.ord, v_product, w.id, c.id, (v_row.quantity_text)::numeric
    from public.warehouses w
    join public.branches br on br.id = w.branch_id
    join public.products pr on pr.id = v_product
    join public.colors c on c.organization_id = pr.organization_id
    where br.organization_id = pr.organization_id
      and (
        (v_row.warehouse_id_text is not null and w.id::text = v_row.warehouse_id_text)
        or (v_row.warehouse_id_text is null and v_row.warehouse_code is not null and lower(w.code) = lower(v_row.warehouse_code))
        or (v_row.warehouse_id_text is null and v_row.warehouse_code is null and v_row.warehouse_name is not null
            and (lower(w.name_ar) = lower(v_row.warehouse_name) or lower(coalesce(w.name_en, '')) = lower(v_row.warehouse_name)))
      )
      and (
        (v_row.color_id_text is not null and c.id::text = v_row.color_id_text)
        or (v_row.color_id_text is null and v_row.color_name is not null
            and (lower(c.name_ar) = lower(v_row.color_name) or lower(coalesce(c.name_en, '')) = lower(v_row.color_name)))
      )
    limit 1;
    if not found then
      raise exception 'Row %: warehouse or colour not found', v_row.ord using errcode = 'P0002';
    end if;
  end loop;

  if exists (
    select 1 from pg_temp.color_import_rows
    group by product_id, warehouse_id, color_id having count(*) > 1
  ) then
    raise exception 'The file lists the same item, warehouse and colour more than once'
      using errcode = '23505';
  end if;

  if exists (
    select 1
    from pg_temp.color_import_rows r
    join public.products p on p.id = r.product_id
    where not p.has_colors
  ) then
    raise exception 'One of the items does not track colours yet; turn colour tracking on first'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from pg_temp.color_import_rows r
    where not exists (
      select 1 from public.product_variants pv
      where pv.product_id = r.product_id and pv.color_id = r.color_id and pv.is_active
    )
  ) then
    raise exception 'One of the colours is not linked to its item; link it before allocating'
      using errcode = '23514';
  end if;

  -- Lock every touched item in a fixed order, then compare against the live unclassified balance.
  for v_row in
    select distinct product_id from pg_temp.color_import_rows order by product_id
  loop
    perform 1 from public.products where id = v_row.product_id for update;
  end loop;

  for v_group in
    select r.product_id, r.warehouse_id, sum(r.quantity) as requested
    from pg_temp.color_import_rows r
    group by r.product_id, r.warehouse_id
    order by r.warehouse_id, r.product_id
  loop
    select coalesce(sum(quantity_in - quantity_out), 0) into v_unclassified
    from public.stock_movements
    where warehouse_id = v_group.warehouse_id and product_id = v_group.product_id and variant_id is null;
    if v_group.requested > v_unclassified then
      raise exception 'The file allocates % but only % is unclassified for this item in that warehouse',
        v_group.requested, v_unclassified using errcode = '23514';
    end if;
    v_remaining := v_unclassified - v_group.requested;
  end loop;

  for v_group in
    select r.product_id, r.warehouse_id,
           jsonb_agg(jsonb_build_object('color_id', r.color_id, 'quantity', r.quantity) order by r.color_id) as lines,
           (select coalesce(sum(quantity_in - quantity_out), 0) from public.stock_movements sm
             where sm.warehouse_id = r.warehouse_id and sm.product_id = r.product_id and sm.variant_id is null) as unclassified,
           sum(r.quantity) as requested
    from pg_temp.color_import_rows r
    group by r.product_id, r.warehouse_id
    order by r.warehouse_id, r.product_id
  loop
    v_allocation_id := private.post_stock_color_allocation_impl(
      v_group.warehouse_id,
      v_group.product_id,
      v_group.lines,
      nullif(btrim(coalesce(p_notes, '')), ''),
      v_group.requested < v_group.unclassified
    );
    v_ids := array_append(v_ids, v_allocation_id);
    v_posted_qty := v_posted_qty + v_group.requested;
  end loop;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_org, (select w.branch_id from public.warehouses w
                  join pg_temp.color_import_rows r on r.warehouse_id = w.id
                  order by w.id limit 1),
    (select auth.uid()), 'inventory.color_allocation_imported', 'stock_color_allocations', v_ids[1],
    jsonb_build_object('rows', v_count, 'allocations', to_jsonb(v_ids), 'quantity', v_posted_qty,
      'notes', nullif(btrim(coalesce(p_notes, '')), '')));

  return jsonb_build_object('rows', v_count, 'allocations', to_jsonb(v_ids), 'quantity', v_posted_qty);
end $$;

create or replace function public.import_stock_color_allocations(p_rows jsonb, p_notes text default null)
returns jsonb
language sql
set search_path = ''
as $$ select private.import_stock_color_allocations_impl(p_rows, p_notes); $$;

-- ------------------------------------------------------------- reversal keeps a balance trail
create or replace function private.reverse_stock_color_allocation_impl(
  p_allocation_id uuid,
  p_reason text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alloc public.stock_color_allocations%rowtype;
  v_line record;
  v_balance numeric;
  v_trail jsonb := '[]'::jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'A reason is required to reverse an allocation' using errcode = '22023';
  end if;

  select * into v_alloc from public.stock_color_allocations where id = p_allocation_id for update;
  if not found then
    raise exception 'Allocation not found' using errcode = 'P0002';
  end if;
  if v_alloc.status <> 'posted' then
    raise exception 'Only a posted allocation can be reversed' using errcode = '22023';
  end if;
  if not private.has_permission('inventory.move', v_alloc.branch_id)
    or not private.has_org_permission(array['colors.manage','products.manage'], v_alloc.organization_id) then
    raise exception 'You do not have permission to reverse an allocation' using errcode = '42501';
  end if;
  if not exists (select 1 from public.stock_color_allocation_lines where allocation_id = p_allocation_id) then
    raise exception 'This allocation has no lines to reverse' using errcode = '22023';
  end if;

  -- Lock the item first so a concurrent issue cannot consume the colour while it is checked.
  perform 1 from public.products where id = v_alloc.product_id for update;

  for v_line in
    select l.*, p.base_unit
    from public.stock_color_allocation_lines l
    join public.products p on p.id = v_alloc.product_id
    where l.allocation_id = p_allocation_id
    order by l.color_id
    for update of l
  loop
    select coalesce(sum(quantity_in - quantity_out), 0) into v_balance
    from public.stock_movements
    where warehouse_id = v_alloc.warehouse_id and product_id = v_alloc.product_id
      and variant_id = v_line.variant_id;
    if v_balance < v_line.quantity then
      raise exception 'The colour balance is not enough to reverse this allocation (% available, % needed)',
        v_balance, v_line.quantity using errcode = '23514';
    end if;

    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
      quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base
    ) values (
      v_alloc.organization_id, v_alloc.branch_id, v_alloc.warehouse_id, v_alloc.product_id, v_line.variant_id,
      now(), 'color_allocation', 0, v_line.quantity, v_line.unit_cost, (select auth.uid()), v_line.quantity,
      v_line.base_unit, 1
    );

    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
      quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base
    ) values (
      v_alloc.organization_id, v_alloc.branch_id, v_alloc.warehouse_id, v_alloc.product_id, null,
      now(), 'color_allocation', v_line.quantity, 0, v_line.unit_cost, (select auth.uid()), v_line.quantity,
      v_line.base_unit, 1
    );

    v_trail := v_trail || jsonb_build_object(
      'color_id', v_line.color_id,
      'variant_id', v_line.variant_id,
      'quantity', v_line.quantity,
      'colour_balance_before', v_balance,
      'colour_balance_after', v_balance - v_line.quantity);
  end loop;

  update public.stock_color_allocations
  set status = 'reversed', reversed_by = (select auth.uid()), reversed_at = now(),
      reversal_reason = btrim(p_reason)
  where id = p_allocation_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_alloc.organization_id, v_alloc.branch_id, (select auth.uid()),
    'inventory.color_allocation_reversed', 'stock_color_allocations', p_allocation_id,
    jsonb_build_object('status', v_alloc.status, 'allocated_quantity', v_alloc.allocated_quantity),
    jsonb_build_object('status', 'reversed', 'reason', btrim(p_reason), 'colours', v_trail));
end $$;

revoke all on function private.unlink_product_color_impl(uuid,uuid), private.link_product_color_impl(uuid,uuid),
  private.import_stock_color_allocations_impl(jsonb,text),
  private.reverse_stock_color_allocation_impl(uuid,text),
  private.product_color_usage(uuid,uuid) from public, anon;
revoke all on function public.unlink_product_color(uuid,uuid), public.link_product_color(uuid,uuid),
  public.import_stock_color_allocations(jsonb,text),
  public.reverse_stock_color_allocation(uuid,text) from public, anon;

grant execute on function private.unlink_product_color_impl(uuid,uuid), private.link_product_color_impl(uuid,uuid),
  private.import_stock_color_allocations_impl(jsonb,text),
  private.reverse_stock_color_allocation_impl(uuid,text) to authenticated;
grant execute on function public.unlink_product_color(uuid,uuid), public.link_product_color(uuid,uuid),
  public.import_stock_color_allocations(jsonb,text),
  public.reverse_stock_color_allocation(uuid,text) to authenticated;
