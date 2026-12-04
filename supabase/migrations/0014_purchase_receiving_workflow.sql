-- Purchase receiving workflow: separate PO approval, receipt draft and atomic stock posting.
create table public.purchase_receipts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  branch_id uuid not null references public.branches(id),
  receipt_number text not null,
  receipt_date date not null,
  purchase_order_id uuid not null references public.documents(id),
  warehouse_id uuid not null references public.warehouses(id),
  status text not null default 'draft' check (status in ('draft','posted','cancelled')),
  notes text,
  received_by uuid references public.profiles(id),
  posted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, receipt_number)
);

create table public.purchase_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.purchase_receipts(id) on delete cascade,
  purchase_order_line_id uuid not null references public.document_lines(id),
  product_id uuid not null references public.products(id),
  variant_id uuid references public.product_variants(id),
  received_quantity numeric(20,4) not null check (received_quantity > 0),
  accepted_quantity numeric(20,4) not null check (accepted_quantity >= 0),
  rejected_quantity numeric(20,4) not null check (rejected_quantity >= 0),
  unit_code text not null,
  conversion_to_base numeric(20,8) not null default 1 check (conversion_to_base > 0),
  unit_cost numeric(20,4) not null check (unit_cost >= 0),
  notes text,
  check (received_quantity = accepted_quantity + rejected_quantity),
  unique (receipt_id, purchase_order_line_id)
);

alter table public.stock_movements
  add column purchase_receipt_id uuid references public.purchase_receipts(id),
  add column purchase_receipt_line_id uuid references public.purchase_receipt_lines(id);

create unique index stock_movements_purchase_receipt_line_in_idx
  on public.stock_movements(purchase_receipt_line_id)
  where purchase_receipt_line_id is not null and movement_type = 'purchase_receipt_in';

create index purchase_receipts_branch_date_idx
  on public.purchase_receipts(branch_id, receipt_date desc);
create index purchase_receipts_order_idx
  on public.purchase_receipts(purchase_order_id);
create index purchase_receipt_lines_order_line_idx
  on public.purchase_receipt_lines(purchase_order_line_id);

alter table public.purchase_receipts enable row level security;
alter table public.purchase_receipt_lines enable row level security;

insert into public.permissions(code, description_ar, description_en)
values ('purchases.receive','استلام وفحص المشتريات وإضافتها للمخزون','Receive and inspect purchased goods into inventory')
on conflict (code) do nothing;

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from public.roles r
cross join public.permissions p
where r.code in ('admin','storekeeper') and p.code = 'purchases.receive'
on conflict do nothing;

create policy purchase_receipts_select on public.purchase_receipts
for select to authenticated
using (private.has_any_permission(array['purchases.view','purchases.receive','purchases.post'], branch_id));

create policy purchase_receipts_insert on public.purchase_receipts
for insert to authenticated
with check (
  status = 'draft'
  and private.has_permission('purchases.receive', branch_id)
  and exists (
    select 1 from public.branches b
    where b.id = branch_id and b.organization_id = organization_id
  )
  and exists (
    select 1 from public.warehouses w
    where w.id = warehouse_id and w.branch_id = branch_id and w.is_active
  )
  and exists (
    select 1 from public.documents d
    where d.id = purchase_order_id and d.organization_id = organization_id
      and d.branch_id = branch_id and d.document_type = 'purchase_order'
  )
);

create policy purchase_receipts_update_draft on public.purchase_receipts
for update to authenticated
using (status = 'draft' and private.has_permission('purchases.receive', branch_id))
with check (status in ('draft','posted') and private.has_permission('purchases.receive', branch_id));

create policy purchase_receipt_lines_select on public.purchase_receipt_lines
for select to authenticated
using (exists (
  select 1 from public.purchase_receipts r
  where r.id = receipt_id
    and private.has_any_permission(array['purchases.view','purchases.receive','purchases.post'], r.branch_id)
));

create policy purchase_receipt_lines_insert on public.purchase_receipt_lines
for insert to authenticated
with check (exists (
  select 1 from public.purchase_receipts r
  where r.id = receipt_id and r.status = 'draft'
    and private.has_permission('purchases.receive', r.branch_id)
));

create policy purchase_receipt_lines_update on public.purchase_receipt_lines
for update to authenticated
using (exists (
  select 1 from public.purchase_receipts r
  where r.id = receipt_id and r.status = 'draft'
    and private.has_permission('purchases.receive', r.branch_id)
))
with check (exists (
  select 1 from public.purchase_receipts r
  where r.id = receipt_id and r.status = 'draft'
    and private.has_permission('purchases.receive', r.branch_id)
));

create or replace function public.approve_purchase_order(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_document public.documents%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_document
  from public.documents
  where id = p_document_id
  for update;

  if not found or v_document.document_type <> 'purchase_order' then
    raise exception 'Purchase order not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('purchases.approve', v_document.branch_id) then
    raise exception 'You do not have permission to approve purchase orders' using errcode = '42501';
  end if;
  if v_document.status <> 'draft' then
    raise exception 'Only draft purchase orders can be approved' using errcode = '22023';
  end if;
  if not exists (select 1 from public.document_lines l where l.document_id = p_document_id) then
    raise exception 'Purchase order has no lines' using errcode = '22023';
  end if;

  update public.documents set status = 'approved' where id = p_document_id;
  insert into public.audit_log (
    organization_id, branch_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    v_document.organization_id, v_document.branch_id, auth.uid(),
    'purchase_order.approved', 'documents', p_document_id,
    jsonb_build_object('status',v_document.status),
    jsonb_build_object('status','approved')
  );
end;
$$;

revoke all on function public.approve_purchase_order(uuid) from public, anon;
grant execute on function public.approve_purchase_order(uuid) to authenticated;

create or replace function public.create_purchase_receipt_draft(
  p_organization_id uuid,
  p_branch_id uuid,
  p_receipt_number text,
  p_receipt_date date,
  p_purchase_order_id uuid,
  p_warehouse_id uuid,
  p_notes text,
  p_lines jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public, private, pg_temp
as $$
declare
  v_receipt_id uuid;
  v_order public.documents%rowtype;
  v_line jsonb;
  v_order_line public.document_lines%rowtype;
  v_product public.products%rowtype;
  v_received numeric(20,4);
  v_accepted numeric(20,4);
  v_rejected numeric(20,4);
  v_already_received numeric(20,4);
  v_unit_cost numeric(20,4);
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not private.has_permission('purchases.receive', p_branch_id) then
    raise exception 'You do not have permission to receive purchases' using errcode = '42501';
  end if;
  if nullif(trim(p_receipt_number),'') is null or p_receipt_date is null then
    raise exception 'Receipt number and date are required' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_lines,'[]'::jsonb)) = 0 then
    raise exception 'At least one receipt line is required' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where coalesce((x->>'received_quantity')::numeric,0) <= 0
       or coalesce((x->>'accepted_quantity')::numeric,-1) < 0
       or coalesce((x->>'rejected_quantity')::numeric,-1) < 0
       or coalesce((x->>'received_quantity')::numeric,0) <>
          coalesce((x->>'accepted_quantity')::numeric,0) + coalesce((x->>'rejected_quantity')::numeric,0)
  ) then
    raise exception 'Received quantity must equal accepted plus rejected quantities' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    group by x->>'purchase_order_line_id' having count(*) > 1
  ) then
    raise exception 'A purchase order line can appear only once per receipt' using errcode = '22023';
  end if;

  select * into v_order
  from public.documents
  where id = p_purchase_order_id
    and organization_id = p_organization_id
    and branch_id = p_branch_id
    and document_type = 'purchase_order'
  for update;

  if not found or v_order.status not in ('approved','partially_received') then
    raise exception 'Purchase order must be approved before receiving goods' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.warehouses w
    where w.id = p_warehouse_id and w.branch_id = p_branch_id and w.is_active
  ) then
    raise exception 'Receiving warehouse is invalid or inactive' using errcode = '22023';
  end if;

  insert into public.purchase_receipts (
    organization_id, branch_id, receipt_number, receipt_date,
    purchase_order_id, warehouse_id, status, notes, received_by
  ) values (
    p_organization_id, p_branch_id, upper(trim(p_receipt_number)), p_receipt_date,
    p_purchase_order_id, p_warehouse_id, 'draft', nullif(trim(p_notes),''), auth.uid()
  ) returning id into v_receipt_id;

  for v_line in select value from jsonb_array_elements(p_lines)
  loop
    select * into v_order_line
    from public.document_lines
    where id = (v_line->>'purchase_order_line_id')::uuid
      and document_id = p_purchase_order_id
    for update;

    if not found then
      raise exception 'A receipt line does not belong to the selected purchase order' using errcode = '22023';
    end if;

    select * into v_product
    from public.products
    where id = v_order_line.product_id and organization_id = p_organization_id and is_active;

    if not found then
      raise exception 'Purchase order contains an invalid or inactive product' using errcode = '22023';
    end if;

    v_received := (v_line->>'received_quantity')::numeric;
    v_accepted := (v_line->>'accepted_quantity')::numeric;
    v_rejected := (v_line->>'rejected_quantity')::numeric;

    select coalesce(sum(rl.received_quantity),0) into v_already_received
    from public.purchase_receipt_lines rl
    join public.purchase_receipts rh on rh.id = rl.receipt_id
    where rl.purchase_order_line_id = v_order_line.id and rh.status = 'posted';

    if v_already_received + v_received > v_order_line.quantity then
      raise exception 'Receipt quantity exceeds the remaining purchase order quantity for line %', v_order_line.id using errcode = '23514';
    end if;

    v_unit_cost := greatest(0, (v_order_line.unit_price -
      (v_order_line.discount_amount / nullif(v_order_line.quantity,0))) * v_order.exchange_rate);

    insert into public.purchase_receipt_lines (
      receipt_id, purchase_order_line_id, product_id, variant_id,
      received_quantity, accepted_quantity, rejected_quantity,
      unit_code, conversion_to_base, unit_cost, notes
    ) values (
      v_receipt_id, v_order_line.id, v_order_line.product_id, v_order_line.variant_id,
      v_received, v_accepted, v_rejected,
      v_product.base_unit, 1, v_unit_cost, nullif(trim(v_line->>'notes'),'')
    );
  end loop;

  return v_receipt_id;
end;
$$;

revoke all on function public.create_purchase_receipt_draft(uuid,uuid,text,date,uuid,uuid,text,jsonb) from public, anon;
grant execute on function public.create_purchase_receipt_draft(uuid,uuid,text,date,uuid,uuid,text,jsonb) to authenticated;

create or replace function public.post_purchase_receipt(p_receipt_id uuid)
returns void
language plpgsql
security invoker
set search_path = public, private, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  update public.purchase_receipts
  set status = 'posted', posted_at = now()
  where id = p_receipt_id and status = 'draft'
    and private.has_permission('purchases.receive', branch_id);
  if not found then
    raise exception 'Receipt not found, already posted or permission denied' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.post_purchase_receipt(uuid) from public, anon;
grant execute on function public.post_purchase_receipt(uuid) to authenticated;

create or replace function private.apply_purchase_receipt_posting()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_line public.purchase_receipt_lines%rowtype;
  v_order public.documents%rowtype;
  v_order_line public.document_lines%rowtype;
  v_already_received numeric(20,4);
  v_base_quantity numeric(20,4);
  v_lock_key text;
begin
  if old.status <> 'draft' or new.status <> 'posted' then
    raise exception 'Invalid purchase receipt status transition' using errcode = '22023';
  end if;
  if auth.uid() is null or not private.has_permission('purchases.receive', new.branch_id)
     or not private.has_permission('inventory.move', new.branch_id) then
    raise exception 'You do not have permission to post purchase receipts to stock' using errcode = '42501';
  end if;

  select * into v_order from public.documents
  where id = new.purchase_order_id for update;
  if not found or v_order.status not in ('approved','partially_received') then
    raise exception 'Purchase order is not approved for receiving' using errcode = '22023';
  end if;
  if v_order.organization_id <> new.organization_id or v_order.branch_id <> new.branch_id then
    raise exception 'Purchase receipt and order scope do not match' using errcode = '22023';
  end if;
  if not exists (select 1 from public.purchase_receipt_lines where receipt_id = new.id) then
    raise exception 'Purchase receipt has no lines' using errcode = '22023';
  end if;

  for v_line in
    select * from public.purchase_receipt_lines
    where receipt_id = new.id order by purchase_order_line_id
  loop
    select * into v_order_line
    from public.document_lines
    where id = v_line.purchase_order_line_id and document_id = new.purchase_order_id
    for update;
    if not found or v_order_line.product_id <> v_line.product_id
       or v_order_line.variant_id is distinct from v_line.variant_id then
      raise exception 'Receipt line no longer matches its purchase order line' using errcode = '22023';
    end if;

    select coalesce(sum(rl.received_quantity),0) into v_already_received
    from public.purchase_receipt_lines rl
    join public.purchase_receipts rh on rh.id = rl.receipt_id
    where rl.purchase_order_line_id = v_order_line.id
      and rh.status = 'posted' and rh.id <> new.id;

    if v_already_received + v_line.received_quantity > v_order_line.quantity then
      raise exception 'Posted receipts exceed ordered quantity for line %', v_order_line.id using errcode = '23514';
    end if;

    if v_line.received_quantity <> v_line.accepted_quantity + v_line.rejected_quantity
       or v_line.accepted_quantity < 0 or v_line.rejected_quantity < 0 then
      raise exception 'Receipt accepted/rejected quantities are invalid' using errcode = '22023';
    end if;

    if v_line.accepted_quantity > 0 then
      v_base_quantity := v_line.accepted_quantity * v_line.conversion_to_base;
      v_lock_key := new.warehouse_id::text || ':' || v_line.product_id::text || ':' || coalesce(v_line.variant_id::text,'');
      perform pg_advisory_xact_lock(hashtextextended(v_lock_key, 0));

      insert into public.stock_movements (
        organization_id, branch_id, warehouse_id, product_id, variant_id,
        movement_date, movement_type, quantity_in, quantity_out, unit_cost,
        source_document_id, created_by, entered_quantity, unit_code, conversion_to_base,
        purchase_receipt_id, purchase_receipt_line_id
      ) values (
        new.organization_id, new.branch_id, new.warehouse_id, v_line.product_id, v_line.variant_id,
        new.receipt_date::timestamptz, 'purchase_receipt_in', v_base_quantity, 0, v_line.unit_cost,
        new.purchase_order_id, auth.uid(), v_line.accepted_quantity, v_line.unit_code, v_line.conversion_to_base,
        new.id, v_line.id
      );
    end if;
  end loop;

  update public.documents d
  set status = case
    when not exists (
      select 1 from public.document_lines ol
      where ol.document_id = d.id
      and (
        select coalesce(sum(rl.received_quantity),0)
        from public.purchase_receipt_lines rl
        join public.purchase_receipts rh on rh.id = rl.receipt_id
        where rl.purchase_order_line_id = ol.id and rh.status = 'posted'
          and rh.id <> new.id
      ) + coalesce((
        select sum(rl2.received_quantity)
        from public.purchase_receipt_lines rl2 where rl2.receipt_id = new.id and rl2.purchase_order_line_id = ol.id
      ),0) < ol.quantity
    ) then 'received'
    else 'partially_received'
  end
  where d.id = new.purchase_order_id;

  insert into public.audit_log (
    organization_id, branch_id, actor_id, action, entity_type, entity_id, after_data
  ) values (
    new.organization_id, new.branch_id, auth.uid(), 'purchase_receipt.posted',
    'purchase_receipts', new.id,
    jsonb_build_object('purchase_order_id',new.purchase_order_id,'warehouse_id',new.warehouse_id,'receipt_number',new.receipt_number)
  );

  return new;
end;
$$;

revoke all on function private.apply_purchase_receipt_posting() from public, anon, authenticated;

drop trigger if exists apply_purchase_receipt_posting on public.purchase_receipts;
create trigger apply_purchase_receipt_posting
after update of status on public.purchase_receipts
for each row
when (old.status is distinct from new.status and new.status = 'posted')
execute function private.apply_purchase_receipt_posting();

comment on table public.purchase_receipts is
  'Purchase receiving header. Draft receipts do not affect inventory; posting creates accepted-stock movements atomically.';
comment on table public.purchase_receipt_lines is
  'Purchase receiving inspection lines. Received quantity is split into accepted and rejected; only accepted quantity enters stock.';
