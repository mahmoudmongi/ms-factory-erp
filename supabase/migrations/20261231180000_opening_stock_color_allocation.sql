-- Opening stock colour allocation.
--
-- Items already in the warehouse hold their quantity in the unclassified bucket (movements with
-- no variant). Allocating that balance to colours is a reclassification, not a purchase:
--   * the same quantity leaves the unclassified bucket and enters the colour variant,
--   * both legs carry the same FIFO unit cost, so item quantity and value never change,
--   * no document, journal or receipt is created,
--   * the pair is written in one transaction and recorded for audit,
--   * the remainder may stay unclassified only when the caller says so explicitly.
-- A posted allocation can be reversed by an audited counter-allocation (colour -> unclassified).

create table if not exists public.stock_color_allocations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  branch_id uuid not null references public.branches(id) on delete restrict,
  warehouse_id uuid not null references public.warehouses(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft','posted','reversed')),
  allocated_quantity numeric not null default 0 check (allocated_quantity >= 0),
  unclassified_before numeric not null default 0,
  keep_remainder_unclassified boolean not null default false,
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  posted_by uuid references public.profiles(id),
  posted_at timestamptz,
  reversed_by uuid references public.profiles(id),
  reversed_at timestamptz,
  reversal_reason text,
  constraint stock_color_allocations_notes_length check (notes is null or length(btrim(notes)) <= 500)
);

create index if not exists stock_color_allocations_item_idx
  on public.stock_color_allocations(warehouse_id, product_id, status);
create index if not exists stock_color_allocations_org_idx
  on public.stock_color_allocations(organization_id, branch_id, posted_at desc);

create table if not exists public.stock_color_allocation_lines (
  id uuid primary key default gen_random_uuid(),
  allocation_id uuid not null references public.stock_color_allocations(id) on delete cascade,
  color_id uuid not null references public.colors(id) on delete restrict,
  variant_id uuid references public.product_variants(id) on delete restrict,
  quantity numeric not null check (quantity > 0),
  unit_cost numeric not null default 0 check (unit_cost >= 0),
  unique (allocation_id, color_id)
);

create index if not exists stock_color_allocation_lines_color_idx
  on public.stock_color_allocation_lines(color_id);

alter table public.stock_color_allocations enable row level security;
alter table public.stock_color_allocation_lines enable row level security;

drop policy if exists stock_color_allocations_select on public.stock_color_allocations;
create policy stock_color_allocations_select on public.stock_color_allocations for select to authenticated
  using (private.has_permission('inventory.view', branch_id));

drop policy if exists stock_color_allocation_lines_select on public.stock_color_allocation_lines;
create policy stock_color_allocation_lines_select on public.stock_color_allocation_lines for select to authenticated
  using (exists (
    select 1 from public.stock_color_allocations a
    where a.id = allocation_id and private.has_permission('inventory.view', a.branch_id)
  ));

revoke all on public.stock_color_allocations, public.stock_color_allocation_lines from public, anon, authenticated;
grant select on public.stock_color_allocations, public.stock_color_allocation_lines to authenticated;

-- --------------------------------------------------------------------- post an allocation
create or replace function private.post_stock_color_allocation_impl(
  p_warehouse_id uuid,
  p_product_id uuid,
  p_lines jsonb,
  p_notes text default null,
  p_keep_remainder_unclassified boolean default false
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_product public.products%rowtype;
  v_warehouse public.warehouses%rowtype;
  v_unclassified numeric;
  v_requested numeric := 0;
  v_blended_cost numeric;
  v_allocation_id uuid;
  v_line record;
  v_color_id uuid;
  v_variant_id uuid;
  v_seen uuid[] := '{}'::uuid[];
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_product from public.products where id = p_product_id for update;
  if not found then
    raise exception 'Item not found' using errcode = 'P0002';
  end if;
  select * into v_warehouse from public.warehouses where id = p_warehouse_id;
  if not found or v_warehouse.branch_id is null then
    raise exception 'Warehouse not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('inventory.move', v_warehouse.branch_id)
    or not private.has_org_permission(array['colors.manage','products.manage'], v_product.organization_id) then
    raise exception 'You do not have permission to allocate opening balances' using errcode = '42501';
  end if;
  if not v_product.has_colors then
    raise exception 'Turn on colour tracking for this item before allocating its balance' using errcode = '22023';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one colour line' using errcode = '22023';
  end if;

  -- Everything still sitting in the unclassified bucket for this warehouse.
  select coalesce(sum(sm.quantity_in - sm.quantity_out), 0) into v_unclassified
  from public.stock_movements sm
  where sm.warehouse_id = p_warehouse_id and sm.product_id = p_product_id and sm.variant_id is null;

  for v_line in
    select (item->>'color_id')::uuid as color_id,
           coalesce((item->>'quantity')::numeric, 0) as quantity
    from jsonb_array_elements(p_lines) item
  loop
    if v_line.color_id is null then
      raise exception 'Every allocation line needs a colour' using errcode = '22023';
    end if;
    if v_line.color_id = any(v_seen) then
      raise exception 'The same colour appears twice in this allocation' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_line.color_id);
    if v_line.quantity is null or v_line.quantity <= 0 then
      raise exception 'Every allocation line needs a positive quantity' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.colors c
      where c.id = v_line.color_id and c.organization_id = v_product.organization_id
    ) then
      raise exception 'Colour does not belong to this item organization' using errcode = '23514';
    end if;
    v_requested := v_requested + v_line.quantity;
  end loop;

  if v_requested > v_unclassified then
    raise exception 'The allocation exceeds the unclassified balance of this warehouse (%)', v_unclassified
      using errcode = '23514';
  end if;
  if v_requested < v_unclassified and not coalesce(p_keep_remainder_unclassified, false) then
    raise exception 'Allocated % of %. Allocate the whole balance or record the remainder as unclassified on purpose.',
      v_requested, v_unclassified using errcode = '23514';
  end if;

  -- One blended cost for the moved quantity keeps the item value identical after the move.
  v_blended_cost := private.fifo_unit_cost(p_warehouse_id, p_product_id, null, v_requested);

  insert into public.stock_color_allocations(
    organization_id, branch_id, warehouse_id, product_id, status, allocated_quantity,
    unclassified_before, keep_remainder_unclassified, notes, created_by, posted_by, posted_at
  ) values (
    v_product.organization_id, v_warehouse.branch_id, p_warehouse_id, p_product_id, 'posted', v_requested,
    v_unclassified, coalesce(p_keep_remainder_unclassified, false), nullif(btrim(coalesce(p_notes, '')), ''),
    (select auth.uid()), (select auth.uid()), now()
  ) returning id into v_allocation_id;

  for v_line in
    select (item->>'color_id')::uuid as color_id,
           coalesce((item->>'quantity')::numeric, 0) as quantity
    from jsonb_array_elements(p_lines) item
  loop
    v_color_id := v_line.color_id;
    v_variant_id := private.ensure_product_color_variant_impl(p_product_id, v_color_id, null);

    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
      quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base
    ) values (
      v_product.organization_id, v_warehouse.branch_id, p_warehouse_id, p_product_id, null, now(),
      'color_allocation', 0, v_line.quantity, v_blended_cost, (select auth.uid()), v_line.quantity,
      v_product.base_unit, 1
    );

    insert into public.stock_movements(
      organization_id, branch_id, warehouse_id, product_id, variant_id, movement_date, movement_type,
      quantity_in, quantity_out, unit_cost, created_by, entered_quantity, unit_code, conversion_to_base
    ) values (
      v_product.organization_id, v_warehouse.branch_id, p_warehouse_id, p_product_id, v_variant_id, now(),
      'color_allocation', v_line.quantity, 0, v_blended_cost, (select auth.uid()), v_line.quantity,
      v_product.base_unit, 1
    );

    insert into public.stock_color_allocation_lines(allocation_id, color_id, variant_id, quantity, unit_cost)
    values (v_allocation_id, v_color_id, v_variant_id, v_line.quantity, v_blended_cost);
  end loop;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_product.organization_id, v_warehouse.branch_id, (select auth.uid()),
    'inventory.color_allocation_posted', 'stock_color_allocations', v_allocation_id,
    jsonb_build_object('product_id', p_product_id, 'warehouse_id', p_warehouse_id,
      'allocated_quantity', v_requested, 'unclassified_before', v_unclassified,
      'keep_remainder_unclassified', coalesce(p_keep_remainder_unclassified, false),
      'unit_cost', v_blended_cost, 'notes', nullif(btrim(coalesce(p_notes, '')), '')));
  return v_allocation_id;
end $$;

create or replace function public.post_stock_color_allocation(
  p_warehouse_id uuid, p_product_id uuid, p_lines jsonb,
  p_notes text default null, p_keep_remainder_unclassified boolean default false
) returns uuid
language sql
set search_path = ''
as $$ select private.post_stock_color_allocation_impl(p_warehouse_id, p_product_id, p_lines, p_notes, p_keep_remainder_unclassified); $$;

-- ----------------------------------------------------------- reverse a posted allocation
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

  for v_line in
    select l.*, p.base_unit
    from public.stock_color_allocation_lines l
    join public.products p on p.id = v_alloc.product_id
    where l.allocation_id = p_allocation_id
  loop
    if (select coalesce(sum(quantity_in - quantity_out), 0) from public.stock_movements
        where warehouse_id = v_alloc.warehouse_id and product_id = v_alloc.product_id
          and variant_id = v_line.variant_id) < v_line.quantity then
      raise exception 'The colour balance is not enough to reverse this allocation' using errcode = '23514';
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
  end loop;

  update public.stock_color_allocations
  set status = 'reversed', reversed_by = (select auth.uid()), reversed_at = now(),
      reversal_reason = btrim(p_reason)
  where id = p_allocation_id;

  insert into public.audit_log(organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_alloc.organization_id, v_alloc.branch_id, (select auth.uid()),
    'inventory.color_allocation_reversed', 'stock_color_allocations', p_allocation_id,
    jsonb_build_object('status', v_alloc.status, 'allocated_quantity', v_alloc.allocated_quantity),
    jsonb_build_object('status', 'reversed', 'reason', btrim(p_reason)));
end $$;

create or replace function public.reverse_stock_color_allocation(p_allocation_id uuid, p_reason text)
returns void
language sql
set search_path = ''
as $$ select private.reverse_stock_color_allocation_impl(p_allocation_id, p_reason); $$;

revoke all on function private.post_stock_color_allocation_impl(uuid,uuid,jsonb,text,boolean) from public, anon;
revoke all on function private.reverse_stock_color_allocation_impl(uuid,text) from public, anon;
revoke all on function public.post_stock_color_allocation(uuid,uuid,jsonb,text,boolean) from public, anon;
revoke all on function public.reverse_stock_color_allocation(uuid,text) from public, anon;
grant execute on function private.post_stock_color_allocation_impl(uuid,uuid,jsonb,text,boolean) to authenticated;
grant execute on function private.reverse_stock_color_allocation_impl(uuid,text) to authenticated;
grant execute on function public.post_stock_color_allocation(uuid,uuid,jsonb,text,boolean) to authenticated;
grant execute on function public.reverse_stock_color_allocation(uuid,text) to authenticated;
